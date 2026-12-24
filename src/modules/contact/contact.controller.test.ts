import assert from "node:assert/strict";
import test from "node:test";
import { contactInquirySchema } from "./contact.schema.js";

test("contactInquirySchema accepts valid general and partnership inquiries", () => {
    const parsed = contactInquirySchema.parse({
        name: "Rahim Uddin",
        email: "rahim@example.com",
        category: "PARTNERSHIP",
        message: "We run an online bookshop in Dhaka and would like to discuss a partnership.",
    });
    assert.equal(parsed.category, "PARTNERSHIP");
});

test("contactInquirySchema rejects invalid emails and short messages", () => {
    assert.throws(() => {
        contactInquirySchema.parse({
            name: "A",
            email: "not-an-email",
            category: "GENERAL",
            message: "short",
        });
    });
});
