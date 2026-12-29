import { AxioHttpRequest, AxioHttpResponse } from "../../../Helper/http/HttpTypes";
import { StatusCodes } from "../../../config/Keys/StatusCode";
import buildResponse, { ResponseBuilder, sendResponse } from "../../helper/responseBuilder.helper";
import AuthService from "../../../Services/Auth/AuthService.service";
import SessionStore from "../../../Services/Auth/SessionStore.service";
import CookieCodec from "../../../Services/Auth/CookieCodec.helper";
import PermissionChecker from "../../../Services/Auth/PermissionChecker.helper";
import AuthEvents from "../../../Services/Auth/AuthEvents.service";
import LoginRateLimiter from "../../../Services/Auth/LoginRateLimiter.service";
import { SESSION_COOKIE_NAME, SESSION_TTL_MS } from "../../../config/Keys/Permissions";
import {
  ChangePasswordRequestBody,
  LoginRequestBody,
} from "../../../config/Interfaces/Auth/auth.interface";

const MIN_PASSWORD_LENGTH = 8;

export default class AuthController {
  private readonly authService: AuthService;

  constructor() {
    this.authService = new AuthService();
  }

  public async login(request: AxioHttpRequest, reply: AxioHttpResponse): Promise<ResponseBuilder> {
    const { username, password } = (request.body as LoginRequestBody | undefined) ?? {};

    if (!username || typeof username !== "string") {
      return sendResponse(reply, buildResponse(StatusCodes.BAD_REQUEST, "Username is required"));
    }
    if (!password || typeof password !== "string") {
      return sendResponse(reply, buildResponse(StatusCodes.BAD_REQUEST, "Password is required"));
    }

    const cooldownRemaining = LoginRateLimiter.getCooldownRemaining(request.ip, username);
    if (cooldownRemaining > 0) {
      return sendResponse(
        reply,
        buildResponse(
          StatusCodes.TOO_MANY_REQUESTS,
          `Too many failed login attempts. Try again in ${Math.ceil(cooldownRemaining / 1000)}s.`,
        ),
      );
    }

    const result = await this.authService.login(username, password);
    if (!result.success || !result.user) {
      LoginRateLimiter.recordFailure(request.ip, username);
      return sendResponse(reply, buildResponse(StatusCodes.UNAUTHORIZED, result.message));
    }
    LoginRateLimiter.recordSuccess(request.ip, username);

    const session = SessionStore.createSession(
      result.user.username,
      result.user.role,
      result.user.mustChangePassword,
    );
    this.setSessionCookie(reply, session.sid);

    return sendResponse(
      reply,
      buildResponse(StatusCodes.OK, "Login successful", {
        username: result.user.username,
        role: result.user.role,
        permissions: PermissionChecker.getPermissionsForRole(result.user.role),
        mustChangePassword: result.user.mustChangePassword,
      }),
    );
  }

  public async logout(request: AxioHttpRequest, reply: AxioHttpResponse): Promise<ResponseBuilder> {
    const sid = this.extractSid(request);
    if (sid) {
      SessionStore.revokeSession(sid);
    }
    reply.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
    return sendResponse(reply, buildResponse(StatusCodes.OK, "Logged out successfully"));
  }

  public async me(request: AxioHttpRequest, reply: AxioHttpResponse): Promise<ResponseBuilder> {
    const authUser = request.authUser;
    if (!authUser) {
      return sendResponse(reply, buildResponse(StatusCodes.UNAUTHORIZED, "Not authenticated"));
    }
    return sendResponse(
      reply,
      buildResponse(StatusCodes.OK, "OK", {
        username: authUser.username,
        role: authUser.role,
        mustChangePassword: authUser.mustChangePassword,
        permissions: PermissionChecker.getPermissionsForRole(authUser.role),
      }),
    );
  }

  public async changePassword(
    request: AxioHttpRequest,
    reply: AxioHttpResponse,
  ): Promise<ResponseBuilder> {
    const authUser = request.authUser;
    if (!authUser) {
      return sendResponse(reply, buildResponse(StatusCodes.UNAUTHORIZED, "Not authenticated"));
    }

    const { currentPassword, newPassword } = (request.body as ChangePasswordRequestBody | undefined) ?? {};
    if (!currentPassword || typeof currentPassword !== "string") {
      return sendResponse(
        reply,
        buildResponse(StatusCodes.BAD_REQUEST, "Current password is required"),
      );
    }
    if (!newPassword || typeof newPassword !== "string" || newPassword.length < MIN_PASSWORD_LENGTH) {
      return sendResponse(
        reply,
        buildResponse(
          StatusCodes.BAD_REQUEST,
          `New password must be at least ${MIN_PASSWORD_LENGTH} characters`,
        ),
      );
    }

    const cooldownRemaining = LoginRateLimiter.getCooldownRemaining(request.ip, authUser.username);
    if (cooldownRemaining > 0) {
      return sendResponse(
        reply,
        buildResponse(
          StatusCodes.TOO_MANY_REQUESTS,
          `Too many failed attempts. Try again in ${Math.ceil(cooldownRemaining / 1000)}s.`,
        ),
      );
    }

    const result = await this.authService.changeOwnPassword(
      authUser.username,
      currentPassword,
      newPassword,
    );
    if (!result.success) {
      if (result.invalidCurrentPassword) {
        LoginRateLimiter.recordFailure(request.ip, authUser.username);
      }
      return sendResponse(reply, buildResponse(StatusCodes.BAD_REQUEST, result.message));
    }
    LoginRateLimiter.recordSuccess(request.ip, authUser.username);

    // Rotate the session so a still-live cookie can't keep referencing the old password state.
    SessionStore.revokeSessionsForUser(authUser.username);
    AuthEvents.emit("user-revoked", authUser.username);
    const session = SessionStore.createSession(authUser.username, authUser.role, false);
    this.setSessionCookie(reply, session.sid);

    return sendResponse(
      reply,
      buildResponse(StatusCodes.OK, "Password changed successfully", {
        username: authUser.username,
        role: authUser.role,
        permissions: PermissionChecker.getPermissionsForRole(authUser.role),
        mustChangePassword: false,
      }),
    );
  }

  private setSessionCookie(reply: AxioHttpResponse, sid: string): void {
    const cookieValue = CookieCodec.encode({ sid, iat: Date.now() });
    reply.setCookie(SESSION_COOKIE_NAME, cookieValue, {
      httpOnly: true,
      sameSite: "lax",
      secure: "auto",
      path: "/",
      maxAge: SESSION_TTL_MS / 1000,
    });
  }

  private extractSid(request: AxioHttpRequest): string | null {
    const rawCookie = request.cookies[SESSION_COOKIE_NAME];
    const payload = rawCookie ? CookieCodec.decode(rawCookie) : null;
    return payload ? payload.sid : null;
  }
}
