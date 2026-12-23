import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { prisma } from "../src/lib/prisma.js";
import { normalizeListingUrl } from "../src/modules/books/listing-identity.js";
import { createAlert, updateAlert } from "../src/modules/alerts/alerts.service.js";
import {
    ensureEmailPauseToken,
    getEmailPreferences,
    pauseEmailAlertsWithToken,
} from "../src/modules/users/email-preferences.service.js";

const runId = randomUUID();
const userId = `phase2-qa-${runId}`;
const email = `phase2-${runId}@example.invalid`;
const link = `https://www.rokomari.com/book/phase2-qa-${runId}`;
let listingId: string | undefined;

async function expectUniqueConflict(operation: () => Promise<unknown>) {
    await assert.rejects(operation, (error: unknown) =>
        error !== null && typeof error === "object" && "code" in error && error.code === "P2002"
    );
}

try {
    const user = await prisma.user.create({
        data: { id: userId, name: "Phase 2 QA", email, updatedAt: new Date() },
    });
    const listing = await prisma.listing.create({
        data: {
            site: "rokomari",
            url: link,
            normalizedUrl: normalizeListingUrl("rokomari", link),
            title: "BookHuntBD Phase 2 QA listing",
        },
    });
    listingId = listing.id;

    const alertInput = {
        listingId: listing.id,
        title: listing.title,
        targetPrice: 999,
        link,
        site: "rokomari" as const,
    };
    const [first, concurrent] = await Promise.all([
        createAlert(user.id, alertInput),
        createAlert(user.id, alertInput),
    ]);
    assert.equal(first.id, concurrent.id, "concurrent alert creation should reuse one row");
    assert.equal(await prisma.priceAlert.count({ where: { userId } }), 1);

    const paused = await updateAlert(user.id, first.id, { isActive: false });
    assert.equal(paused?.isActive, false, "pause should persist");
    const resumed = await updateAlert(user.id, first.id, { isActive: true });
    assert.equal(resumed?.isActive, true, "resume should persist");

    await prisma.priceAlert.update({
        where: { id: first.id },
        data: {
            isActive: false,
            notifiedAt: new Date(),
            checkStatus: "TRIGGERED",
            notificationStatus: "SENT",
        },
    });
    const rearmed = await createAlert(user.id, alertInput);
    assert.equal(rearmed.triggerGeneration, 1, "re-arming should advance the trigger generation");
    assert.equal(rearmed.notifiedAt, null, "re-arming should clear the previous trigger");
    assert.equal(rearmed.isActive, true);

    const outboxPayload = {
        bookTitle: listing.title,
        currentPrice: 950,
        targetPrice: 999,
        bookLink: link,
        site: "rokomari",
    };
    const outboxData = {
        alertId: rearmed.id,
        generation: rearmed.triggerGeneration,
        idempotencyKey: `price-alert/${rearmed.id}/${rearmed.triggerGeneration}`,
        recipient: user.email,
        payload: outboxPayload,
        updatedAt: new Date(),
    };
    await prisma.notificationOutbox.create({ data: outboxData });
    await expectUniqueConflict(() => prisma.notificationOutbox.create({
        data: { ...outboxData, idempotencyKey: `${outboxData.idempotencyKey}/duplicate` },
    }));

    const token = await ensureEmailPauseToken(user.id);
    assert.equal(await pauseEmailAlertsWithToken(token), true, "unsubscribe confirmation should consume its token");
    assert.equal(await pauseEmailAlertsWithToken(token), false, "unsubscribe token should be single-use");
    assert.equal((await getEmailPreferences(user.id))?.emailAlertsPaused, true);

    console.log("Alert uniqueness, concurrent create, pause/resume, re-arm, outbox uniqueness, and single-use email preference checks passed.");
    console.log("No provider call was made and no email was sent.");
} catch (error) {
    console.error(error instanceof Error ? error.message : "Alert smoke check failed.");
    process.exitCode = 1;
} finally {
    await prisma.user.deleteMany({ where: { id: userId } });
    if (listingId) await prisma.listing.deleteMany({ where: { id: listingId } });
    await prisma.$disconnect();
}
