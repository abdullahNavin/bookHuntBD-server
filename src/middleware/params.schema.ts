import { z } from "zod";

const safeId = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);

export const idParamsSchema = z.object({ id: safeId });
