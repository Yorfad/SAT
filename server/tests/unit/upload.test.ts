import { describe, it, expect } from "vitest";
import path from "path";
import { resolveUploadPath, resolveRequestedUploadFile } from "../../src/config/upload";

const root = path.resolve("/tmp/sat-uploads-test");

describe("sanitización de archivos (regresión C2: path traversal)", () => {
  it("nombre simple dentro del directorio", () => {
    expect(resolveRequestedUploadFile("abc.pdf", root)).toBe(path.join(root, "abc.pdf"));
  });

  it("rechaza ../ y rutas absolutas", () => {
    expect(resolveRequestedUploadFile("../.env", root)).toBeNull();
    expect(resolveRequestedUploadFile("../../.env", root)).toBeNull();
    expect(resolveRequestedUploadFile("..\\..\\.env", root)).toBeNull();
    expect(resolveRequestedUploadFile("sub/abc.pdf", root)).toBeNull();
    expect(resolveRequestedUploadFile("/etc/passwd", root)).toBeNull();
    expect(resolveRequestedUploadFile("..", root)).toBeNull();
    expect(resolveRequestedUploadFile("", root)).toBeNull();
  });

  it("resolveUploadPath (rutas guardadas en BD) no puede salir del directorio", () => {
    expect(resolveUploadPath("../secret", root)).toBeNull();
    expect(resolveUploadPath("a/../../secret", root)).toBeNull();
    expect(resolveUploadPath("x\0.pdf", root)).toBeNull();
    expect(resolveUploadPath("ok.pdf", root)).toBe(path.join(root, "ok.pdf"));
  });
});
