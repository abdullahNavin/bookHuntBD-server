import assert from "node:assert/strict";
import test from "node:test";
import { validatePromotionPayload } from "./promotions.service.js";

test("sponsor banner accepts valid https URLs and rejects javascript: URLs", () => {
    const valid = validatePromotionPayload("home_sponsor_banner", {
        enabled: true,
        title: "Book Fair",
        imageUrl: "https://example.com/banner.jpg",
        destinationUrl: "https://example.com/fair",
        altText: "Book Fair Banner",
    });
    assert.equal(valid.enabled, true);

    assert.throws(() => {
        validatePromotionPayload("home_sponsor_banner", {
            enabled: true,
            imageUrl: "javascript:alert(1)",
            destinationUrl: "https://example.com",
        });
    });

    assert.throws(() => {
        validatePromotionPayload("search_sponsor_banner", {
            enabled: true,
            imageUrl: "https://example.com/img.png",
            destinationUrl: "data:text/html,<script>alert(1)</script>",
        });
    });
});

test("entry modal validates fields and defaults cleanly", () => {
    const modal = validatePromotionPayload("entry_modal", {
        enabled: false,
        title: "Welcome",
        description: "Compare book prices across Bangladesh.",
    });
    assert.equal(modal.enabled, false);
    assert.equal(modal.title, "Welcome");
});
