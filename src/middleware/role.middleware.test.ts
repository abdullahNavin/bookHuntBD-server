import assert from "node:assert/strict";
import test from "node:test";
import type { Request, Response } from "express";
import { requireRole } from "./role.middleware.js";

function runGuard(user: Request["user"], allowed: Array<"USER" | "VIEWER" | "ADMIN">) {
    let statusCode: number | undefined;
    let body: unknown;
    let nextCalled = false;
    const req = { user } as Request;
    const res = {
        status(code: number) { statusCode = code; return this; },
        json(value: unknown) { body = value; return this; },
    } as unknown as Response;
    requireRole(...allowed)(req, res, (() => { nextCalled = true; }) as never);
    return { statusCode, body, nextCalled };
}

test("admin-only routes reject signed-out and ordinary users", () => {
    assert.equal(runGuard(undefined, ["ADMIN"]).statusCode, 401);
    assert.equal(runGuard({ id: "u1", email: "u@example.test", name: "User", role: "USER" }, ["ADMIN"]).statusCode, 403);
});

test("read-only roles pass only when explicitly allowed", () => {
    assert.equal(runGuard({ id: "v1", email: "v@example.test", name: "Viewer", role: "VIEWER" }, ["VIEWER", "ADMIN"]).nextCalled, true);
    assert.equal(runGuard({ id: "u1", email: "u@example.test", name: "User", role: "USER" }, ["VIEWER", "ADMIN"]).nextCalled, false);
});
