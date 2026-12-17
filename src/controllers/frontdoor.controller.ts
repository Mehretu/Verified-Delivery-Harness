import {
  DeliverInputSchema,
  OrderStatusInputSchema,
  SubmitOrderInputSchema,
} from "../schemas/contract.schema.js";
import type { DeliveryService } from "../services/delivery.service.js";
import type { OrderService } from "../services/order.service.js";
import type {
  DeliverResult,
  DescribeOutput,
  OrderStatusOutput,
  SubmitOrderOutput,
} from "../types/contract.types.js";

export class FrontDoorController {
  constructor(
    private readonly orderService: OrderService,
    private readonly deliveryService: DeliveryService
  ) {}

  describe(): DescribeOutput {
    return this.orderService.describe();
  }

  submitOrder(rawInput: unknown): SubmitOrderOutput {
    const input = SubmitOrderInputSchema.parse(rawInput);
    return this.orderService.submitOrder(input);
  }

  orderStatus(rawInput: unknown): OrderStatusOutput {
    const input = OrderStatusInputSchema.parse(rawInput);
    return this.orderService.getOrderStatus(input.order_id);
  }

  async deliver(rawInput: unknown): Promise<DeliverResult> {
    const input = DeliverInputSchema.parse(rawInput);
    return await this.deliveryService.deliver(input);
  }

  async handleWebhook(
    event: Record<string, unknown>,
    webhookId?: string
  ): Promise<{ received: boolean }> {
    return await this.deliveryService.handleWebhookEvent(event, webhookId);
  }
}
