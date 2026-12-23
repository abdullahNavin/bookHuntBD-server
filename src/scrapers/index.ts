import type { Scraper } from "./base.scraper.js";
import { BookShoperScraper } from "./bookshoper.service.js";
import { DheeBooksScraper } from "./dheebooks.service.js";
import { BoiBazarScraper } from "./boibazar.service.js";
import { HarekRokomScraper } from "./harekrokom.service.js";
import { EboigharScraper } from "./eboighar.service.js";
import { BaatigharScraper } from "./baatighar.service.js";
import { RokomariScraper } from "./rokomari.service.js";
import { WafilifeScraper } from "./wafilife.service.js";
import { ProthomaScraper } from "./prothoma.service.js";
import { config } from "../config.js";

export const allScrapers: Scraper[] = [
    new BookShoperScraper(),
    new DheeBooksScraper(),
    new BoiBazarScraper(),
    new HarekRokomScraper(),
    new EboigharScraper(),
    new BaatigharScraper(),
    new RokomariScraper(),
    new WafilifeScraper(),
    new ProthomaScraper(),
];

const policyRestrictedScrapers: Record<string, boolean> = {
    boibazar: config.ENABLE_BOIBAZAR_SCRAPER,
    rokomari: config.ENABLE_ROKOMARI_SCRAPER,
};

export const scrapers = allScrapers.filter((scraper) =>
    policyRestrictedScrapers[scraper.site] ?? true
);

export const disabledScrapers = allScrapers.filter((scraper) =>
    !scrapers.some((enabled) => enabled.site === scraper.site)
);

export type { Scraper, BookResult } from "./base.scraper.js";
export { withTimeout } from "./base.scraper.js";
