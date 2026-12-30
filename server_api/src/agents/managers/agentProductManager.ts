import type { Attributes, CreationAttributes, WhereOptions } from "sequelize";
import { YpAgentProduct, YpAgentProductRun } from "../models/registry.js";

type ProductFields = Attributes<YpAgentProduct>;

export class AgentProductManager {
  getAgentProducts(filters: WhereOptions<ProductFields> = {}) {
    return YpAgentProduct.findAll({ where: filters });
  }

  getAgentProduct(id: number) {
    return YpAgentProduct.findByPk(id);
  }

  createAgentProduct(data: CreationAttributes<YpAgentProduct>) {
    return YpAgentProduct.create(data);
  }

  private async requireProduct(id: number) {
    const product = await this.getAgentProduct(id);
    if (!product) throw new Error("Agent product not found");
    return product;
  }

  async updateAgentProduct(id: number, updates: Partial<ProductFields>) {
    const product = await this.requireProduct(id);
    return product.update(updates);
  }

  async deleteAgentProduct(id: number) {
    const product = await this.requireProduct(id);
    await product.destroy();
  }

  getAgentProductRuns(id: number) {
    return YpAgentProductRun.findAll({
      include: [
        {
          association: "Subscription",
          required: true,
          attributes: [],
          where: { agent_product_id: id },
        },
      ],
    });
  }

  async getAgentProductStatus(id: number) {
    const product = await YpAgentProduct.findByPk(id, {
      attributes: ["status"],
    });
    if (!product) throw new Error("Agent product not found");
    return product.status;
  }
}
