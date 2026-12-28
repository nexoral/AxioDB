import HttpRouter from "../../Helper/http/HttpRouter.helper";
import { AuthorInfo, AvailableRoutes } from "../config/keys";
import buildResponse, {
  ResponseBuilder,
} from "../helper/responseBuilder.helper";
import { StatusCodes } from "../../config/Keys/StatusCode";
import { AxioDB } from "../../Services/Indexation.operation";
import { getAxioDBPackageInfo } from "../../Helper/PackageInfo.helper";

import dbRouter from "./Routers/DB.routes";
import collectionRouter from "./Routers/Collection.routes";
import indexRouter from "./Routers/Index.routes";
import OperationRouter from "./Routers/Operation.routes";
import authRouter from "./Routers/Auth.routes";
import userManagementRouter from "./Routers/UserManagement.routes";
import roleManagementRouter from "./Routers/RoleManagement.routes";
import transactionRouter from "./Routers/Transaction.routes";
import StatsController from "../controller/Stats.controller";
import { getSystemInfo } from "../../Helper/SystemInfo.helper";
import { requireAuth, requireFreshPassword } from "../middleware/auth.middleware";
import { requirePermission } from "../middleware/permission.middleware";
import { PERMISSIONS } from "../../config/Keys/Permissions";

interface RouterOptions {
  AxioDBInstance: AxioDB;
}

export default async function mainRouter(
  router: HttpRouter,
  options: RouterOptions,
): Promise<void> {
  const { AxioDBInstance } = options;

  router.get("/info", async () => {
    const PackageFile = await getAxioDBPackageInfo();
    const Reply: ResponseBuilder = buildResponse(
      StatusCodes.OK,
      "AxioDB Information",
      {
        Package_Name: PackageFile.name,
        AxioDB_Version: PackageFile.version,
        Author_Name: PackageFile.author,
        License: PackageFile.license,
        AuthorDetails: AuthorInfo,
      },
    );
    return Reply;
  });

  router.get("/health", async () => {
    const Reply: ResponseBuilder = buildResponse(
      StatusCodes.OK,
      "Server is healthy",
      {
        status: "ok",
        timestamp: new Date().toISOString(),
        uptimeSeconds: Math.floor(process.uptime()),
      },
    );
    return Reply;
  });

  router.get(
    "/system",
    { preHandler: [requireAuth, requireFreshPassword, requirePermission(PERMISSIONS.DASHBOARD_VIEW)] },
    async () => {
      const systemData = await getSystemInfo(AxioDBInstance);
      return buildResponse(StatusCodes.OK, "System information", systemData);
    },
  );

  router.get("/routes", async (request, reply) => {
    const Reply: ResponseBuilder = buildResponse(
      StatusCodes.OK,
      "Available routes",
      AvailableRoutes,
    );
    return reply.status(200).send(Reply);
  });

  router.get(
    "/dashboard-stats",
    { preHandler: [requireAuth, requireFreshPassword, requirePermission(PERMISSIONS.DASHBOARD_VIEW)] },
    async () => {
      return new StatsController(AxioDBInstance).getDashBoardStat();
    },
  );

  await router.register(dbRouter, {
    prefix: "/db",
    AxioDBInstance: AxioDBInstance,
  });

  await router.register(collectionRouter, {
    prefix: "/collection",
    AxioDBInstance: AxioDBInstance,
  });

  await router.register(OperationRouter, {
    prefix: "/operation",
    AxioDBInstance: AxioDBInstance,
  });

  await router.register(indexRouter, {
    prefix: "/index",
    AxioDBInstance: AxioDBInstance,
  });

  await router.register(transactionRouter, {
    prefix: "/transaction",
    AxioDBInstance: AxioDBInstance,
  });

  await router.register(authRouter, { prefix: "/auth" });
  await router.register(userManagementRouter, { prefix: "/auth/users" });
  await router.register(roleManagementRouter, { prefix: "/auth/roles" });

  router.setNotFoundHandler((request, reply) => {
    return reply
      .status(404)
      .send(
        buildResponse(
          StatusCodes.NOT_FOUND,
          `Route ${request.method}:${request.url} not found`,
        ),
      );
  });
}
