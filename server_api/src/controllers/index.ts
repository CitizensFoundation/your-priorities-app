import { Router } from "express";
import { IndexController } from "./index/IndexController.js";
const router: Router = Router();
router.get("/", IndexController.get);
router.get("/domain{/*splat}", IndexController.get);
router.get("/organization{/*splat}", IndexController.get);
router.get("/community{/*splat}", IndexController.get);
router.get("/agent_bundle{/*splat}", IndexController.get);
router.get("/group{/*splat}", IndexController.get);
router.get("/post{/*splat}", IndexController.get);
router.get("/user{/*splat}", IndexController.get);

export default router;
