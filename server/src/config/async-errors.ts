import { Request, Response, NextFunction } from "express";

// Express 4 no captura promesas rechazadas de handlers async: sin esto, un throw tumba el proceso.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const Layer = require("express/lib/router/layer");

Layer.prototype.handle_request = function (req: Request, res: Response, next: NextFunction) {
  const fn = this.handle;
  if (fn.length > 3) return next();
  try {
    const ret = fn(req, res, next);
    if (ret && typeof ret.catch === "function") ret.catch(next);
  } catch (err) {
    next(err);
  }
};
