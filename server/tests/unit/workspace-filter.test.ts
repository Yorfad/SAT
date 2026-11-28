import { describe, it, expect } from "vitest";
import { buildWorkspaceFilter, requestScopeFilter } from "../../src/middleware/resolveWorkspace";
import { getWorkspaceFilterSQL, lastTwelveMonths, firstDayOf } from "../../src/controllers/admin-dashboard.controller";

describe("buildWorkspaceFilter (regresión A2: alcance vacío)", () => {
  it("consolidado con lista vacía => 1=0 (nunca sin filtro)", () => {
    expect(buildWorkspaceFilter(true, null, [])).toEqual({ clause: "1=0", params: [] });
    expect(buildWorkspaceFilter(true, null, undefined)).toEqual({ clause: "1=0", params: [] });
  });

  it("workspace concreto => columna = ?", () => {
    expect(buildWorkspaceFilter(false, 7, [], "cp.workspace_id")).toEqual({ clause: "cp.workspace_id = ?", params: [7] });
  });

  it("consolidado con ids => IN (...)", () => {
    expect(buildWorkspaceFilter(true, null, [1, 2])).toEqual({ clause: "workspace_id IN (?,?)", params: [1, 2] });
  });

  it("no consolidado sin workspace resuelto => 1=0", () => {
    expect(buildWorkspaceFilter(false, null, [1, 2]).clause).toBe("1=0");
  });

  it("requestScopeFilter usa el estado del request", () => {
    expect(requestScopeFilter({ isConsolidatedView: true, accessibleWorkspaceIds: [] } as any, "x.ws").clause).toBe("1=0");
    expect(requestScopeFilter({ isConsolidatedView: false, workspaceId: 3 } as any, "x.ws")).toEqual({ clause: "x.ws = ?", params: [3] });
  });
});

describe("getWorkspaceFilterSQL del dashboard", () => {
  it("consolidado vacío => AND 1=0", () => {
    expect(getWorkspaceFilterSQL(true, null, [], "mi")).toEqual({ sql: "AND 1=0", params: [] });
    expect(getWorkspaceFilterSQL(true, null, [], "", true)).toEqual({ sql: "AND 1=0", params: [] });
  });

  it("workspace concreto con compartidos", () => {
    expect(getWorkspaceFilterSQL(false, 5, [], "", true)).toEqual({
      sql: "AND (workspace_id = ? OR is_shared = TRUE)",
      params: [5],
    });
  });

  it("expresión de columna personalizada", () => {
    expect(getWorkspaceFilterSQL(true, null, [1, 2], "", false, "COALESCE(a, b)")).toEqual({
      sql: "AND COALESCE(a, b) IN (?,?)",
      params: [1, 2],
    });
  });
});

describe("incomeByMonth: 12 meses consecutivos que terminan en el periodo", () => {
  it("cruza el cambio de año", () => {
    const months = lastTwelveMonths(2026, 3);
    expect(months).toHaveLength(12);
    expect(months[0].key).toBe("2025-04");
    expect(months[11].key).toBe("2026-03");
    for (let i = 1; i < months.length; i++) {
      const prev = months[i - 1].year * 12 + months[i - 1].month;
      expect(months[i].year * 12 + months[i].month).toBe(prev + 1);
    }
  });

  it("firstDayOf normaliza meses fuera de rango", () => {
    expect(firstDayOf(2026, 13)).toBe("2027-01-01");
    expect(firstDayOf(2026, 0)).toBe("2025-12-01");
  });
});
