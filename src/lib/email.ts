import { Resend } from "resend";
import { config } from "../config.js";
import { logEvent } from "./logger.js";

const resend = new Resend(config.RESEND_API_KEY);

interface PriceAlertEmailParams {
    to: string;
    bookTitle: string;
    currentPrice: number;
    targetPrice: number;
    bookLink: string;
    site: string;
    idempotencyKey: string;
    pauseEmailsUrl: string;
}

const HTML_ENTITIES: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
};

function escapeHtml(value: string): string {
    return value.replace(/[&<>"']/g, (character) => HTML_ENTITIES[character]);
}

const RETAILER_HOSTS = [
    "bookshoper.com", "dheebooks.com", "boibazar.com", "harekrokom.com", "eboighar.com",
    "baatighar.com", "rokomari.com", "wafilife.com", "prothoma.com",
];

function safeRetailerUrl(value: string): string {
    try {
        const url = new URL(value);
        const host = url.hostname.toLowerCase();
        if ((url.protocol === "https:" || url.protocol === "http:") &&
            !url.username && !url.password && RETAILER_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
            return url.toString();
        }
    } catch {
        // Use a safe landing page when old or malformed alert data is encountered.
    }
    return new URL("/", config.FRONTEND_URL).toString();
}

function safePreferencesUrl(value: string): string {
    try {
        const url = new URL(value);
        if (url.origin === new URL(config.FRONTEND_URL).origin && url.pathname === "/email-preferences/unsubscribe") {
            return url.toString();
        }
    } catch {
        // Use the account preferences page when the token link is malformed.
    }
    return new URL("/alerts", config.FRONTEND_URL).toString();
}

export async function sendPriceAlertEmail(params: PriceAlertEmailParams) {
    const { to, currentPrice, targetPrice, idempotencyKey } = params;
    const rawBookTitle = params.bookTitle;
    const bookTitle = escapeHtml(rawBookTitle);
    const site = escapeHtml(params.site);
    const bookLink = escapeHtml(safeRetailerUrl(params.bookLink));
    const pauseEmailsUrl = escapeHtml(safePreferencesUrl(params.pauseEmailsUrl));

    const { data, error } = await resend.emails.send({
        from: config.ALERT_FROM_EMAIL,
        to,
        subject: `📚 Price Drop Alert: ${rawBookTitle.replace(/[\r\n]+/g, " ")}`,
        html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #2563eb;">📚 Price Drop Alert!</h2>
        <p>Great news! The book you're tracking has hit your target price.</p>
        <div style="background: #f8fafc; border-radius: 8px; padding: 16px; margin: 16px 0;">
          <h3 style="margin: 0 0 8px 0;">${bookTitle}</h3>
          <p style="margin: 4px 0;"><strong>Current Price:</strong> ৳${currentPrice}</p>
          <p style="margin: 4px 0;"><strong>Your Target:</strong> ৳${targetPrice}</p>
          <p style="margin: 4px 0;"><strong>Site:</strong> ${site}</p>
        </div>
        <a href="${bookLink}" 
           style="display: inline-block; background: #2563eb; color: white; padding: 12px 24px; 
                  border-radius: 6px; text-decoration: none; font-weight: bold;">
          View Book →
        </a>
        <p style="color: #64748b; font-size: 12px; margin-top: 24px;">
          BookHuntBD · Bangladesh<br />
          You received this transactional message because you created a price alert. To stop future alert emails, <a href="${pauseEmailsUrl}">open your email preferences</a> and confirm the change.
        </p>
      </div>
    `,
    }, { idempotencyKey });

    if (error) {
        logEvent("error", "email.price_alert_send_failed", { errorType: error instanceof Error ? error.name : "ProviderError" });
        throw error;
    }

    return data;
}
