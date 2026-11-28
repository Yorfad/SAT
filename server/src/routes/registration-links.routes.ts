import express, { Router, Request, Response, NextFunction } from "express";
import rateLimit from "express-rate-limit";
import { authenticateToken } from "../middleware/auth";
import { requireRoles } from "../middleware/rbac";
import { resolveTenant } from "../middleware/resolveTenant";
import { validateBody } from "../middleware/validate";
import {
  CreateLinkSchema,
  LookupSchema,
  RegisterSchema,
  createRegistrationLink,
  listRegistrationLinks,
  revokeRegistrationLink,
  lookupRegistrationLink,
  registerWithLink,
} from "../controllers/registration-links.controller";

// ---------------------------------------------------------------------------
// Administración: /api/registration-links (admin y superadmin)
// ---------------------------------------------------------------------------
const router = Router();
router.use(authenticateToken);
router.use(requireRoles("admin"));

router.post("/", validateBody(CreateLinkSchema), createRegistrationLink);
router.get("/", listRegistrationLinks);
router.post("/:id/revoke", revokeRegistrationLink);

export default router;

// ---------------------------------------------------------------------------
// Público: /api/public/registration-links (sin JWT)
// ---------------------------------------------------------------------------
export const PUBLIC_BODY_LIMIT = "10kb";
const WINDOW_MS = 15 * 60 * 1000;

export const publicRegistrationRouter = Router();

// Respuestas nunca cacheables (contienen el resultado de validar un token)
publicRegistrationRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Pragma", "no-cache");
  next();
});

// Límite de cuerpo propio (10 kb). app.ts excluye estas rutas del parser global de 2 MB.
publicRegistrationRouter.use(express.json({ limit: PUBLIC_BODY_LIMIT, strict: true }));

// Errores de parseo: respuesta mínima y SIN registrar el cuerpo (podría contener contraseña o token)
publicRegistrationRouter.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  if (!err) return next();
  if (err.type === "entity.too.large") return res.status(413).json({ message: "Solicitud demasiado grande" });
  return res.status(400).json({ message: "Datos inválidos" });
});

publicRegistrationRouter.use(resolveTenant);

// Rate limit por IP (req.ip respeta trust proxy = 1: un X-Forwarded-For falseado no cambia la IP)
const lookupLimiter = rateLimit({
  windowMs: WINDOW_MS,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Demasiados intentos. Intenta de nuevo más tarde." },
});
const registerLimiter = rateLimit({
  windowMs: WINDOW_MS,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Demasiados intentos. Intenta de nuevo más tarde." },
});

publicRegistrationRouter.post("/lookup", lookupLimiter, validateBody(LookupSchema), lookupRegistrationLink);
publicRegistrationRouter.post("/register", registerLimiter, validateBody(RegisterSchema), registerWithLink);
