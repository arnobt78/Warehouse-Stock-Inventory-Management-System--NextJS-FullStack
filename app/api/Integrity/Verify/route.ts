import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/utils/auth";
import { prisma } from "@/prisma/client";
import { verifyRecord } from "@/lib/security/signing";
import { logger } from "@/lib/logger";

export async function GET(request: NextRequest) {
  try {
    const session = await getSessionFromRequest(request);
    if (!session || session.role !== "admin") {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const [products, orders, invoices, stockAllocations, stockTransfers] =
      await Promise.all([
        prisma.product.findMany(),
        prisma.order.findMany(),
        prisma.invoice.findMany(),
        prisma.stockAllocation.findMany(),
        prisma.stockTransfer.findMany(),
      ]);

    const checkCollection = (
      records: Array<Record<string, unknown>>,
      idKey = "id",
    ) => {
      const tampered: string[] = [];
      const unsigned: string[] = [];

      for (const record of records) {
        const result = verifyRecord(record);
        const id = String(record[idKey] ?? "unknown");

        if (!record.signature) {
          unsigned.push(id);
        } else if (!result) {
          tampered.push(id);
        }
      }

      return {
        total: records.length,
        valid: records.length - tampered.length - unsigned.length,
        tampered,
        unsigned,
      };
    };

    const report = {
      products: checkCollection(
        products as unknown as Array<Record<string, unknown>>,
      ),
      orders: checkCollection(
        orders as unknown as Array<Record<string, unknown>>,
      ),
      invoices: checkCollection(
        invoices as unknown as Array<Record<string, unknown>>,
      ),
      stockAllocations: checkCollection(
        stockAllocations as unknown as Array<Record<string, unknown>>,
      ),
      stockTransfers: checkCollection(
        stockTransfers as unknown as Array<Record<string, unknown>>,
      ),
    };

    const totalTampered =
      report.products.tampered.length +
      report.orders.tampered.length +
      report.invoices.tampered.length +
      report.stockAllocations.tampered.length +
      report.stockTransfers.tampered.length;

    return NextResponse.json({
      ok: totalTampered === 0,
      checkedAt: new Date().toISOString(),
      report,
    });
  } catch (error) {
    logger.error("Error verifying record integrity:", error);
    return NextResponse.json(
      { error: "Failed to verify record integrity" },
      { status: 500 },
    );
  }
}