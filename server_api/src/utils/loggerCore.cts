// utils/loggerCore.ts          (one single implementation)
import winston from "winston";
import { logErrorType, redactAuthMetadata } from "./authLogging.js";
import { AirbrakeTransport } from "./loggerAirbrakeTransport.cjs";

export function buildLogger() {
  const transports: winston.transport[] = [
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.simple()
      ),
    }),
  ];

  const projectKey = process.env.AIRBRAKE_API_KEY || process.env.AIRBRAKE_PROJECT_KEY;
  if (process.env.AIRBRAKE_PROJECT_ID && projectKey) {
    transports.push(
      new AirbrakeTransport({
        level: "error",
        projectId: +process.env.AIRBRAKE_PROJECT_ID,
        projectKey,
        environment: process.env.NODE_ENV,
      })
    );
  }

  return winston.createLogger({
    level: process.env.WINSTON_LOG_LEVEL ?? "debug",
    format: winston.format.combine(
      winston.format(info => {
        // Winston can append an Error's message to the operation and copy its
        // properties before formatting. Start fresh and discard the original splat.
        const args = info[Symbol.for("splat")];
        const error = info instanceof Error ? info :
          Array.isArray(args) ? args.find(arg => arg instanceof Error) : undefined;
        const fields = error ? { message: logErrorType(error) } :
          Object.fromEntries(Object.entries(info).map(([key, value]) => [key, redactAuthMetadata(value, key)]));
        return { ...fields, level: info.level, message: fields.message, [Symbol.for("level")]: info.level };
      })(),
      winston.format.timestamp(),
      winston.format.json()
    ),
    transports,
  });
}

