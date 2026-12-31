import { Server, Socket, createServer, isIPv4 } from 'net';
import { createServer as createTLSServer } from 'tls';
import fs from 'fs';
import { AxioDB } from '../../Services/Indexation.operation';
import { ConnectionManager, ConnectionRejectReason } from '../connection/ConnectionManager';
import { CommandHandler } from '../handler/CommandHandler';
import { RequestContext } from '../connection/RequestContext';
import { TCPRequest, TCPResponse } from '../types/protocol.types';
import { MessageFramer } from './protocol';
import { CONNECTION_TIMEOUT, DEFAULT_TCP_PORT, ErrorMessage, StatusCode } from './keys';
import { CommandType } from '../types/command.types';
import AuthEvents from '../../Services/Auth/AuthEvents.service';
import ConnectionRateLimiter from '../connection/ConnectionRateLimiter';
import Logger from "../../Helper/Logger.helper";
import SafeErrorMessage from "../../Helper/SafeErrorMessage.helper";
import TransactionManager from '../connection/TransactionManager';

/** Path to a PEM cert + matching private key, used to encrypt the TCP server with TLS instead of plaintext. */
export interface TCPTLSOptions {
  certPath: string;
  keyPath: string;
}

/** Wire response for each way `ConnectionManager.addConnection` can reject a new socket. */
const CONNECTION_REJECTION_RESPONSES: Record<
  ConnectionRejectReason,
  { id: string; statusCode: number; message: string }
> = {
  [ConnectionRejectReason.SERVER_OVERLOAD]: {
    id: 'server_overload',
    statusCode: StatusCode.SERVICE_UNAVAILABLE,
    message: ErrorMessage.SERVER_OVERLOAD,
  },
  [ConnectionRejectReason.IP_LIMIT_EXCEEDED]: {
    id: 'ip_limit_exceeded',
    statusCode: StatusCode.TOO_MANY_REQUESTS,
    message: ErrorMessage.TOO_MANY_CONNECTIONS_FROM_IP,
  },
  [ConnectionRejectReason.RATE_LIMITED]: {
    id: 'rate_limited',
    statusCode: StatusCode.TOO_MANY_REQUESTS,
    message: ErrorMessage.TOO_MANY_CONNECTION_ATTEMPTS,
  },
};

/**
 * TCP Server for AxioDB
 * Provides remote access to AxioDB via TCP protocol
 */
export default async function createAxioDBTCPServer(
  axioDB: AxioDB,
  port: number = DEFAULT_TCP_PORT,
  requireAuth: boolean = true,
  tlsOptions?: TCPTLSOptions,
): Promise<Server> {
  const host = process.env.AXIODB_HOST || "127.0.0.1";
  const isLoopbackHost =
    host === "localhost" ||
    host === "::1" ||
    (isIPv4(host) && host.startsWith("127."));
  if (!tlsOptions && !isLoopbackHost) {
    throw new Error("TCP TLS is required when binding outside loopback.");
  }

  const connectionManager = new ConnectionManager();
  const commandHandler = new CommandHandler(axioDB, connectionManager, requireAuth);
  let server: Server;

  // Connection-attempt rate limiting is relevant as soon as the TCP surface is up at all,
  // independent of TCPAuth (it guards raw connection churn, not logins).
  ConnectionRateLimiter.startCleanupSweep();
  TransactionManager.getInstance().startCleanupSweep();
  commandHandler.getDBHandler().startCleanupSweep();

  // Setup connection manager event handlers
  setupConnectionManagerHandlers(connectionManager, commandHandler);

  // Bridge HTTP-side auth mutations (role change, password reset, deletion) into this
  // TCP server's own connection state - see AuthEvents.service.ts. AxioDB is a
  // singleton with at most one TCP server per process, so this is a single
  // process-lifetime subscription, not a per-connection leak.
  AuthEvents.on('user-revoked', (username: string) => {
    connectionManager.revokeAuthForUser(username);
  });

  const connectionListener = (socket: Socket): void => {
    const idleTimeout = Number(process.env.AXIODB_TCP_IDLE_TIMEOUT) || CONNECTION_TIMEOUT;
    socket.setTimeout(idleTimeout);
    socket.on('timeout', () => {
      Logger.warn(`[AxioDB TCP] Socket inactive for 60s from ${socket.remoteAddress}, closing connection.`);
      socket.destroy();
    });
    socket.on('data', () => {
      socket.setTimeout(idleTimeout);
    });
    handleNewConnection(socket, connectionManager, commandHandler);
    socket.setTimeout(idleTimeout);
  };

  if (tlsOptions) {
    // Reading here (rather than in Indexation.operation.ts) keeps file I/O and the actual
    // TLS wiring in the same module that owns the TCP server. AxioDB itself only validates
    // that the paths exist before ever getting here - fail-fast, not a silent plaintext
    // fallback if a read fails unexpectedly (e.g. permissions changed between checks).
    const cert = fs.readFileSync(tlsOptions.certPath);
    const key = fs.readFileSync(tlsOptions.keyPath);
    server = createTLSServer({ cert, key }, connectionListener);
  } else {
    server = createServer(connectionListener);
  }

  // Setup server error handling
  server.on('error', (error: Error) => {
    Logger.error('[AxioDB TCP Server] Server error:', error);
  });

  server.on('close', () => {
    TransactionManager.getInstance().stopCleanupSweep();
    commandHandler.getDBHandler().stopCleanupSweep();
  });

  // Start listening
  server.listen(port, host, () => {
    Logger.info(
      `[AxioDB TCP Server] Started Listening on port ${port}${tlsOptions ? ' (TLS)' : ''}`,
    );
  });

  return server;
}

/**
 * Setup connection manager event handlers
 */
function setupConnectionManagerHandlers(connectionManager: ConnectionManager, commandHandler: CommandHandler): void {
  connectionManager.on('connection:added', (connectionId: string, remoteAddress: string) => {
    Logger.info(`[AxioDB TCP] Client connected: ${connectionId} from ${remoteAddress}`);
  });

  connectionManager.on('connection:removed', (connectionId: string) => {
    Logger.info(`[AxioDB TCP] Client disconnected: ${connectionId}`);
    commandHandler.getDBHandler().cleanupConnection(connectionId);
    TransactionManager.getInstance().rollbackAllForConnection(connectionId).catch((error) => {
      Logger.error(`[AxioDB TCP] Error rolling back transactions for ${connectionId}:`, error);
    });
  });

  connectionManager.on('error', (error: Error, connectionId: string) => {
    Logger.error(`[AxioDB TCP] Error on connection ${connectionId}:`, error);
  });

  connectionManager.on('socket:error', (error: Error, connectionId: string) => {
    Logger.error(`[AxioDB TCP] Socket error on connection ${connectionId}:`, error);
  });

  connectionManager.on('socket:closed', (connectionId: string, hadError: boolean) => {
    if (hadError) {
      Logger.info(`[AxioDB TCP] Connection ${connectionId} closed with error`);
    }
  });

  connectionManager.on('socket:timeout', (connectionId: string) => {
    Logger.info(`[AxioDB TCP] Connection ${connectionId} timed out`);
  });
}

/**
 * Handle new client connection
 */
function handleNewConnection(
  socket: Socket,
  connectionManager: ConnectionManager,
  commandHandler: CommandHandler
): void {
  const result = connectionManager.addConnection(socket);

  if ('rejected' in result) {
    const { id, statusCode, message } = CONNECTION_REJECTION_RESPONSES[result.rejected];
    const errorResponse: TCPResponse = { id, statusCode, message, error: message };

    try {
      socket.write(MessageFramer.encode(errorResponse));
    } catch (error) {
      Logger.error('[AxioDB TCP] Error sending rejection response:', error);
    }

    socket.end();
    return;
  }

  const { connectionId } = result;

  // Setup message handler. Registered as a named listener (rather than an anonymous
  // closure kept forever) so it can be removed on disconnect - otherwise every past
  // connection leaves a permanent no-op listener on the shared ConnectionManager,
  // and every subsequent message pays O(n) dead-listener invocations.
  const onMessage = async (connId: string, message: TCPRequest, clientSocket: Socket) => {
    if (connId !== connectionId) return; // Only handle messages for this connection

    await handleMessage(connId, message, clientSocket, commandHandler, connectionManager);
  };
  connectionManager.on('message', onMessage);

  const onConnectionRemoved = (removedConnectionId: string) => {
    if (removedConnectionId !== connectionId) return; // Not this connection - keep listening
    connectionManager.off('message', onMessage);
    connectionManager.off('connection:removed', onConnectionRemoved);
  };
  connectionManager.on('connection:removed', onConnectionRemoved);
}

/**
 * Handle incoming message
 */
async function handleMessage(
  connectionId: string,
  message: TCPRequest,
  socket: Socket,
  commandHandler: CommandHandler,
  connectionManager: ConnectionManager
): Promise<void> {
  try {
    // Create request context
    const context = new RequestContext(message, socket, connectionId);

    // Handle the request
    const response = await commandHandler.handleRequest(context);

    // Send response
    const sent = connectionManager.sendResponse(connectionId, response);

    if (!sent) {
      Logger.error(`[AxioDB TCP] Failed to send response for request ${message.id}`);
    }

    // Handle DISCONNECT command
    if (message.command === CommandType.DISCONNECT) {
      connectionManager.removeConnection(connectionId);
    }
  } catch (error) {
    Logger.error('[AxioDB TCP] Error handling message:', error);

    // Send error response
    const errorResponse: TCPResponse = {
      id: message.id || 'error',
      statusCode: StatusCode.INTERNAL_SERVER_ERROR,
      message: ErrorMessage.INTERNAL_ERROR,
      error: SafeErrorMessage.sanitize(error),
    };

    connectionManager.sendResponse(connectionId, errorResponse);
  }
}
