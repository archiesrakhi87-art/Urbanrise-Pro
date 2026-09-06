import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";
import cors from "cors";
import { pinoHttp } from "pino-http";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import path from "path";
import { db, pool, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();

// Trust the first proxy (Vercel's edge, Replit's reverse proxy, etc.) so that
// req.secure is correct and secure session cookies work behind HTTPS termination.
app.set("trust proxy", 1);

const PgStore = connectPgSimple(session);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);

const isProduction = process.env.NODE_ENV === "production";

// Allow only explicitly configured production origins. Development and the
// current Vercel deployment get exact host entries, never wildcard subdomains.
const rawAllowedOrigins = process.env["ALLOWED_ORIGINS"] ?? "";
const configuredOrigins = rawAllowedOrigins
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const replitDevDomain = process.env["REPLIT_DEV_DOMAIN"];
const replitDomains = (process.env["REPLIT_DOMAINS"] ?? "")
  .split(",")
  .map((d) => d.trim())
  .filter(Boolean)
  .map((d) => `https://${d}`);
const allowedOrigins = new Set([
  ...configuredOrigins,
  ...(!isProduction && replitDevDomain ? [`https://${replitDevDomain}`] : []),
  ...(!isProduction ? replitDomains : []),
  ...(process.env["VERCEL_URL"] ? [`https://${process.env["VERCEL_URL"]}`] : []),
  ...(process.env["VERCEL_PROJECT_PRODUCTION_URL"]
    ? [`https://${process.env["VERCEL_PROJECT_PRODUCTION_URL"]}`]
    : []),
]);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.has(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`CORS: origin '${origin}' not allowed`));
      }
    },
    credentials: true,
  }),
);

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  next();
});

app.use((req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    next();
    return;
  }
  const origin = req.get("origin");
  if (origin && !allowedOrigins.has(origin)) {
    res.status(403).json({ error: "Request origin is not allowed" });
    return;
  }
  next();
});

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));

const sessionSecret = process.env["SESSION_SECRET"];
if (!sessionSecret) {
  throw new Error("SESSION_SECRET environment variable is required");
}

app.use(
  session({
    store: new PgStore({
      pool,
      createTableIfMissing: true,
    }),
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      // Mark the cookie as secure when running behind HTTPS (production/Vercel).
      // Requires "trust proxy" above to correctly detect req.secure.
      secure: isProduction,
      maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
      sameSite: "lax",
    },
  }),
);

// Refresh authorization from the database on every authenticated request.
// This makes role revocation effective immediately instead of trusting a
// potentially stale role stored in a long-lived session.
app.use(async (req, res, next): Promise<void> => {
  if (!req.session.userId) {
    next();
    return;
  }
  try {
    const [user] = await db
      .select({ role: usersTable.role })
      .from(usersTable)
      .where(eq(usersTable.id, req.session.userId));
    if (!user) {
      req.session.destroy(() => undefined);
      res.status(401).json({ error: "Session is no longer valid" });
      return;
    }
    req.session.role = user.role;
    next();
  } catch (err) {
    next(err);
  }
});

app.use("/api", router);

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "API endpoint not found" });
});

app.use(
  (
    err: unknown,
    req: Request,
    res: Response,
    _next: NextFunction,
  ): void => {
    req.log.error({ err }, "Unhandled request error");
    if (res.headersSent) return;
    const status =
      err instanceof SyntaxError && "body" in err
        ? 400
        : err instanceof Error && err.message.startsWith("CORS:")
          ? 403
          : 500;
    res.status(status).json({
      error: status === 500 ? "Internal server error" : "Invalid request",
      requestId: req.id,
    });
  },
);

export default app;
