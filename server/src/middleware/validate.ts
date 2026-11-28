import { AnyZodObject, ZodTypeAny } from "zod";
import { Request, Response, NextFunction } from "express";
export const validate = (schema: AnyZodObject) => (req: Request, res: Response, next: NextFunction) => {
try { schema.parse({ body: req.body, params: req.params, query: req.query }); next(); }
catch (e: any) { res.status(400).json({ message: "Datos inválidos", issues: e.errors }); }
};

/**
 * Valida SOLO el cuerpo y lo REEMPLAZA por el resultado del esquema (valores recortados/normalizados).
 * Con esquemas `.strict()` cualquier campo no declarado produce 400, así el handler nunca ve datos
 * que no estén tipificados. Los mensajes de error no devuelven los valores recibidos.
 */
export const validateBody = (schema: ZodTypeAny) => (req: Request, res: Response, next: NextFunction) => {
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    return res.status(400).json({
      message: "Datos inválidos",
      issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  req.body = parsed.data;
  next();
};
