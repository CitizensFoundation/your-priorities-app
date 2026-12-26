import type { RequestHandler } from "express";
import multer from "multer";

export const multerMultipartResolver: RequestHandler = multer({
  dest: "uploads/",
}).single("file");
