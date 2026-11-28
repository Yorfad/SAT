import jwt from "jsonwebtoken";

export type TestRole = "superadmin" | "admin" | "employee" | "client";

export const USER_IDS: Record<TestRole, number> = {
  superadmin: 1,
  admin: 2,
  employee: 3,
  client: 4,
};

/** Firma un JWT igual que auth.controller (sub, role) con el secreto de pruebas. */
export function tokenFor(role: TestRole, sub: number = USER_IDS[role]): string {
  return jwt.sign({ sub, role, name: `Test ${role}`, tenant: "acme" }, process.env.JWT_SECRET as string, {
    expiresIn: "1h",
  });
}

export function bearer(role: TestRole, sub?: number): string {
  return `Bearer ${tokenFor(role, sub)}`;
}
