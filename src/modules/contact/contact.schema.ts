import { z } from "zod";

export const contactInquirySchema = z.object({
    name: z.string().trim().min(2, "Please enter your name").max(100),
    email: z.string().trim().email("Please enter a valid email address").max(160),
    category: z.enum(["GENERAL", "PARTNERSHIP", "FEEDBACK", "SUPPORT"]).default("GENERAL"),
    message: z.string().trim().min(10, "Please write at least 10 characters").max(2000),
    website: z.string().max(200).optional(), // Honeypot field for spam bots
});

export type ContactInquiryInput = z.infer<typeof contactInquirySchema>;
