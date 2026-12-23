import "dotenv/config";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma.js";

async function bootstrapAdmin() {
    const email = process.env.ADMIN_BOOTSTRAP_EMAIL?.trim().toLowerCase();
    if (!email) throw new Error("Set ADMIN_BOOTSTRAP_EMAIL to a verified existing account before running this command.");

    const promoted = await prisma.$transaction(async (tx) => {
        const existingAdmins = await tx.user.count({ where: { role: "ADMIN" } });
        if (existingAdmins > 0) throw new Error("An administrator already exists; bootstrap is first-admin only.");

        const user = await tx.user.findUnique({ where: { email }, select: { id: true, emailVerified: true, role: true } });
        if (!user || !user.emailVerified || user.role !== "USER") {
            throw new Error("The matching verified user account was not found.");
        }

        const update = await tx.user.updateMany({
            where: { id: user.id, role: "USER", emailVerified: true },
            data: { role: "ADMIN" },
        });
        if (update.count !== 1) throw new Error("The account changed during bootstrap; no administrator was created.");

        await tx.auditLog.create({
            data: {
                id: randomUUID(),
                actorId: user.id,
                action: "BOOTSTRAP_ADMIN",
                target: user.id,
                summary: "First administrator promoted from a verified account by the controlled CLI.",
            },
        });
        return user.id;
    }, { isolationLevel: "Serializable" });

    console.log(`Administrator bootstrap completed for account ${promoted}.`);
}

bootstrapAdmin()
    .catch((error: unknown) => {
        console.error(error instanceof Error ? error.message : "Administrator bootstrap failed.");
        process.exitCode = 1;
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
