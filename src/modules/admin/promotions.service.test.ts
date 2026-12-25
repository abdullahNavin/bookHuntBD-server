import assert from "node:assert/strict";
import test from "node:test";
import { validatePromotionPayload } from "./promotions.service.js";

test("sponsor banner accepts valid https or relative URLs and rejects javascript: URLs", () => {
    const valid = validatePromotionPayload("home_sponsor_banner", {
        enabled: true,
        title: "Book Fair",
        imageUrl: "https://example.com/banner.jpg",
        destinationUrl: "https://example.com/fair",
        altText: "Book Fair Banner",
    });
    assert.equal(valid.enabled, true);

    const relativeValid = validatePromotionPayload("search_sponsor_banner", {
        enabled: true,
        title: "Local Banner",
        imageUrl: "/images/hero-books.png",
        destinationUrl: "/search?query=atomic",
        altText: "Local Banner",
    });
    assert.equal(relativeValid.enabled, true);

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

test("enabled sponsor banner requires both imageUrl and destinationUrl", () => {
    assert.throws(() => {
        validatePromotionPayload("home_sponsor_banner", {
            enabled: true,
            imageUrl: "",
            destinationUrl: "https://example.com",
        });
    });

    assert.throws(() => {
        validatePromotionPayload("search_sponsor_banner", {
            enabled: true,
            imageUrl: "https://example.com/img.png",
            destinationUrl: "",
        });
    });
});

test("entry modal validates fields and requires title + description/image when enabled", () => {
    const disabledModal = validatePromotionPayload("entry_modal", {
        enabled: false,
        title: "Welcome",
        description: "Compare book prices across Bangladesh.",
    });
    assert.equal(disabledModal.enabled, false);
    assert.equal(disabledModal.title, "Welcome");

    assert.throws(() => {
        validatePromotionPayload("entry_modal", {
            enabled: true,
            title: "Welcome",
            description: "",
            imageUrl: "",
        });
    });
});
