import { AxioDB } from '../../Services/Indexation.operation';
import { TCPResponse } from '../types/protocol.types';
import { CommandType } from '../types/command.types';
import { MessageValidator } from '../config/protocol';
import { StatusCode, ErrorMessage, SuccessMessage } from '../config/keys';
import { RequestContext } from '../connection/RequestContext';
import { ConnectionManager } from '../connection/ConnectionManager';
import { TCP_COMMAND_PERMISSIONS, TCP_AUTH_EXEMPT_COMMANDS } from '../config/permissions';
import { isReservedDatabaseName } from '../../config/Keys/Permissions';
import PermissionChecker from '../../Services/Auth/PermissionChecker.helper';
import SafeErrorMessage from '../../Helper/SafeErrorMessage.helper';

import DBHandler from './handlers/DB.handler';
import CollectionHandler from './handlers/Collection.handler';
import OperationHandler from './handlers/Operation.handler';
import AuthHandler from './handlers/Auth.handler';
import TransactionHandler from './handlers/Transaction.handler';
import TransactionManager from '../connection/TransactionManager';

/**
 * Command Handler - Routes TCP commands to appropriate service handlers
 */
export class CommandHandler {
  private dbHandler: DBHandler;
  private collectionHandler: CollectionHandler;
  private operationHandler: OperationHandler;
  private authHandler: AuthHandler;
  private transactionHandler: TransactionHandler;
  private txnManager: TransactionManager;
  private connectionManager: ConnectionManager;
  private requireAuth: boolean;

  constructor(axioDB: AxioDB, connectionManager: ConnectionManager, requireAuth = false) {
    this.connectionManager = connectionManager;
    this.requireAuth = requireAuth;
    this.dbHandler = new DBHandler(axioDB);
    this.collectionHandler = new CollectionHandler(axioDB);
    this.operationHandler = new OperationHandler(axioDB);
    this.authHandler = new AuthHandler();
    this.transactionHandler = new TransactionHandler(axioDB);
    this.txnManager = TransactionManager.getInstance();
  }

  getDBHandler(): DBHandler {
    return this.dbHandler;
  }

  /**
   * Handle incoming TCP request
   */
  async handleRequest(context: RequestContext): Promise<TCPResponse> {
    const { request } = context;

    try {
      // Validate request structure
      MessageValidator.validateRequest(request);

      // Validate command-specific parameters
      MessageValidator.validateParams(request.command, request.params);

      // Reject any attempt to operate on the reserved `config` (RBAC) database,
      // matching the guard already applied on every HTTP route.
      const dbName = (request.params as { dbName?: string })?.dbName;
      if (dbName && isReservedDatabaseName(dbName)) {
        return this.createErrorResponse(request.id, StatusCode.FORBIDDEN, ErrorMessage.RESERVED_DATABASE);
      }

      // Authentication + permission gate (only enforced when the TCP server was started with TCPAuth)
      if (this.requireAuth && !TCP_AUTH_EXEMPT_COMMANDS.has(request.command)) {
        const authUser = this.connectionManager.getAuthUser(context.connectionId);
        if (!authUser) {
          return this.createErrorResponse(request.id, StatusCode.UNAUTHORIZED, ErrorMessage.AUTH_REQUIRED);
        }

        const requiredPermission = TCP_COMMAND_PERMISSIONS[request.command];
        if (!requiredPermission || !PermissionChecker.roleHasPermission(authUser.role, requiredPermission)) {
          return this.createErrorResponse(request.id, StatusCode.FORBIDDEN, ErrorMessage.INSUFFICIENT_PERMISSIONS);
        }
      }

      // Route to appropriate handler
      return await this.routeCommand(context);
    } catch (error) {
      return this.createErrorResponse(
        request.id,
        StatusCode.BAD_REQUEST,
        SafeErrorMessage.sanitize(error),
      );
    }
  }

  /**
   * Route command to appropriate handler
   */
  private async routeCommand(context: RequestContext): Promise<TCPResponse> {
    const { command, params, id } = context.request;

    try {
      switch (command) {
        // System commands
        case CommandType.PING:
          return this.handlePing(id);

        case CommandType.HEALTH:
          return this.handleHealth(id);

        case CommandType.DISCONNECT:
          return this.handleDisconnect(id);

        case CommandType.GET_SYSTEM_INFO:
          return await this.dbHandler.handleGetSystemInfo(id);

        case CommandType.GET_DASHBOARD_STATS:
          return await this.dbHandler.handleGetDashboardStats(id);

        // Authentication & User management commands
        case CommandType.AUTHENTICATE:
          return await this.authHandler.handleAuthenticate(id, params, context.connectionId, context.remoteAddress, this.connectionManager);

        case CommandType.LIST_USERS:
          return await this.authHandler.handleListUsers(id);

        case CommandType.CREATE_USER: {
          const authUser = this.connectionManager.getAuthUser(context.connectionId);
          return await this.authHandler.handleCreateUser(id, params, authUser?.username);
        }

        case CommandType.UPDATE_USER_ROLE: {
          const authUser = this.connectionManager.getAuthUser(context.connectionId);
          return await this.authHandler.handleUpdateUserRole(id, params, authUser?.username);
        }

        case CommandType.RESET_USER_PASSWORD: {
          const authUser = this.connectionManager.getAuthUser(context.connectionId);
          return await this.authHandler.handleResetUserPassword(id, params, authUser?.username);
        }

        case CommandType.CHANGE_PASSWORD: {
          const authUser = this.connectionManager.getAuthUser(context.connectionId);
          return await this.authHandler.handleChangePassword(id, params, context.remoteIp, authUser);
        }

        case CommandType.DELETE_USER: {
          const authUser = this.connectionManager.getAuthUser(context.connectionId);
          return await this.authHandler.handleDeleteUser(id, params, authUser?.username);
        }

        case CommandType.LIST_ROLES:
          return await this.authHandler.handleListRoles(id);

        case CommandType.CREATE_ROLE: {
          const authUser = this.connectionManager.getAuthUser(context.connectionId);
          return await this.authHandler.handleCreateRole(id, params, authUser?.username);
        }

        case CommandType.DELETE_ROLE:
          return await this.authHandler.handleDeleteRole(id, params);

        case CommandType.LIST_PERMISSIONS:
          return await this.authHandler.handleListPermissions(id);

        // Database commands
        case CommandType.CREATE_DB:
          return await this.dbHandler.handleCreateDB(id, params);

        case CommandType.DELETE_DB:
          return await this.dbHandler.handleDeleteDB(id, params);

        case CommandType.DB_EXISTS:
          return await this.dbHandler.handleDBExists(id, params);

        case CommandType.GET_INSTANCE_INFO:
          return await this.dbHandler.handleGetInstanceInfo(id);

        case CommandType.EXPORT_DATABASE:
          return await this.dbHandler.handleExportDatabase(id, params, context.connectionId);

        case CommandType.IMPORT_DATABASE: {
          const authUser = this.connectionManager.getAuthUser(context.connectionId);
          return await this.dbHandler.handleImportDatabase(id, params, context.connectionId, authUser?.username);
        }

        // Collection commands
        case CommandType.CREATE_COLLECTION:
          return await this.collectionHandler.handleCreateCollection(id, params);

        case CommandType.DELETE_COLLECTION:
          return await this.collectionHandler.handleDeleteCollection(id, params);

        case CommandType.COLLECTION_EXISTS:
          return await this.collectionHandler.handleCollectionExists(id, params);

        case CommandType.GET_COLLECTION_INFO:
          return await this.collectionHandler.handleGetCollectionInfo(id, params);

        // Document commands
        case CommandType.INSERT_DOCUMENT:
          return await this.operationHandler.handleInsertDocument(id, params, context.connectionId);

        case CommandType.INSERT_MANY_DOCUMENTS:
          return await this.operationHandler.handleInsertManyDocuments(id, params, context.connectionId);

        case CommandType.QUERY_DOCUMENTS:
          return await this.operationHandler.handleQueryDocuments(id, params);

        case CommandType.QUERY_BY_ID:
          return await this.operationHandler.handleQueryById(id, params);

        case CommandType.FIND_BY_IDS:
          return await this.operationHandler.handleFindByIds(id, params);

        case CommandType.UPDATE_DOCUMENT_BY_ID:
          return await this.operationHandler.handleUpdateById(id, params, context.connectionId);

        case CommandType.UPDATE_DOCUMENTS_BY_QUERY:
          return await this.operationHandler.handleUpdateByQuery(id, params, context.connectionId);

        case CommandType.DELETE_DOCUMENT_BY_ID:
          return await this.operationHandler.handleDeleteById(id, params, context.connectionId);

        case CommandType.DELETE_DOCUMENTS_BY_QUERY:
          return await this.operationHandler.handleDeleteByQuery(id, params, context.connectionId);

        case CommandType.AGGREGATE:
          return await this.operationHandler.handleAggregate(id, params);

        case CommandType.TOTAL_DOCUMENTS:
          return await this.operationHandler.handleTotalDocuments(id, params);

        case CommandType.VECTOR_SEARCH:
          return await this.operationHandler.handleVectorSearch(id, params);

        // Index commands
        case CommandType.CREATE_INDEX:
          return await this.operationHandler.handleCreateIndex(id, params);

        case CommandType.DROP_INDEX:
          return await this.operationHandler.handleDropIndex(id, params);

        case CommandType.LIST_INDEXES:
          return await this.operationHandler.handleListIndexes(id, params);

        // Transaction commands
        case CommandType.BEGIN_TRANSACTION:
          return await this.transactionHandler.handleBegin(id, params, context.connectionId);

        case CommandType.COMMIT_TRANSACTION:
          return await this.transactionHandler.handleCommit(id, params, context.connectionId);

        case CommandType.ROLLBACK_TRANSACTION:
          return await this.transactionHandler.handleRollback(id, params, context.connectionId);

        case CommandType.SAVEPOINT:
          return await this.transactionHandler.handleSavepoint(id, params, context.connectionId);

        case CommandType.ROLLBACK_TO_SAVEPOINT:
          return await this.transactionHandler.handleRollbackToSavepoint(id, params, context.connectionId);

        case CommandType.RELEASE_SAVEPOINT:
          return await this.transactionHandler.handleReleaseSavepoint(id, params, context.connectionId);

        default:
          return this.createErrorResponse(id, StatusCode.BAD_REQUEST, ErrorMessage.UNKNOWN_COMMAND);
      }
    } catch (error) {
      return this.createErrorResponse(
        id,
        StatusCode.INTERNAL_SERVER_ERROR,
        SafeErrorMessage.sanitize(error),
      );
    }
  }

  /**
   * Handle PING command
   */
  private handlePing(requestId: string): TCPResponse {
    return {
      id: requestId,
      statusCode: StatusCode.OK,
      message: SuccessMessage.PING_PONG,
      data: { timestamp: Date.now() },
    };
  }

  private handleHealth(requestId: string): TCPResponse {
    return {
      id: requestId,
      statusCode: StatusCode.OK,
      message: 'AxioDB is healthy',
      data: { status: 'ok', timestamp: Date.now() },
    };
  }

  /**
   * Handle DISCONNECT command
   */
  private handleDisconnect(requestId: string): TCPResponse {
    return {
      id: requestId,
      statusCode: StatusCode.OK,
      message: SuccessMessage.DISCONNECTED,
    };
  }

  /**
   * Create error response
   */
  private createErrorResponse(requestId: string, statusCode: number, message: string): TCPResponse {
    return {
      id: requestId,
      statusCode,
      message,
      error: message,
    };
  }
}
