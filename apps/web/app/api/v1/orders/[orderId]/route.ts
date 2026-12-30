import { getOrder } from "../../commerce";

export async function GET(request: Request, context: { params: Promise<{ orderId: string }> }) {
  return getOrder(request, (await context.params).orderId);
}
