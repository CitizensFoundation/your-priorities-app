import { Router } from "express";
import auth from "../authorization.cjs";
import { CategoryController } from "./categories/CategoryController.js";

const router: Router = Router();

router.get("/:id", auth.can("view category"), CategoryController.get);
router.get(
  "/:id/translatedText",
  auth.can("view category"),
  CategoryController.translate,
);
router.post(
  "/:groupId",
  auth.can("create category"),
  CategoryController.create,
);
router.put("/:id", auth.can("edit category"), CategoryController.update);
router.delete("/:id", auth.can("edit category"), CategoryController.remove);
router.get(
  "/:id/getPostsCount",
  auth.can("edit category"),
  CategoryController.count,
);

export default router;
