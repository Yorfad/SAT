import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import api from "../../lib/api";

/**
 * Registro público de clientes con ENLACE DE UN SOLO USO.
 *
 * - El token viaja en el fragmento de la URL (`/registro#t=<token>`): el navegador nunca lo envía
 *   al servidor en la petición de la página ni en el Referer.
 * - Al cargar se lee una sola vez y se borra de la barra de direcciones (history.replaceState).
 * - Sin token con formato válido NO se hace ninguna petición.
 * - El token no es un JWT ni una cookie: solo sirve en /api/public/registration-links/{lookup,register}.
 * - Tras registrarse, la cuenta queda pendiente de aprobación: nunca hay inicio de sesión automático.
 */

const TOKEN_REGEX = /^[A-Za-z0-9_-]{43}$/;
const NAME_REGEX = /^[\p{L}\p{M}][\p{L}\p{M} .'-]*$/u;
const NIT_REGEX = /^[0-9]+(?:-?[0-9kK])?$/;
const PHONE_REGEX = /^\+?[0-9][0-9 -]*$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Extrae el token del fragmento `#t=...` (null si no existe o el formato no es válido). */
function readTokenFromHash(hash: string): string | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  const value = new URLSearchParams(raw).get("t");
  return value && TOKEN_REGEX.test(value) ? value : null;
}

function publicUrl(path: string): string {
  const base = String(api.defaults.baseURL || "/api").replace(/\/+$/, "");
  return `${base}/public/registration-links/${path}`;
}

async function publicPost(path: "lookup" | "register", body: unknown) {
  const res = await fetch(publicUrl(path), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
  });
  let data: { message?: string; workspaceName?: unknown } | null = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, ok: res.ok, data };
}

type Step = "invalid" | "loading" | "form" | "done";

type FormState = {
  fullName: string;
  nit: string;
  email: string;
  phoneNumber: string;
  password: string;
  confirmPassword: string;
};

/** Validación en el navegador (el servidor valida de nuevo con un esquema estricto). */
function validateRegistration(f: FormState): string | null {
  const name = f.fullName.trim();
  if (name.length < 3 || name.length > 120 || !NAME_REGEX.test(name)) {
    return "El nombre debe tener entre 3 y 120 caracteres y solo letras, espacios, punto, apóstrofe o guion.";
  }
  const nit = f.nit.trim();
  if (nit.length < 4 || nit.length > 20 || !NIT_REGEX.test(nit)) {
    return "El NIT debe tener entre 4 y 20 caracteres: dígitos, un guion opcional y la letra K al final si aplica.";
  }
  const email = f.email.trim();
  if (email && (email.length > 254 || !EMAIL_REGEX.test(email))) return "Correo electrónico inválido.";
  const phone = f.phoneNumber.trim();
  if (phone && (phone.length < 8 || phone.length > 20 || !PHONE_REGEX.test(phone))) {
    return "El teléfono debe tener entre 8 y 20 caracteres: dígitos, +, espacios o guiones.";
  }
  if (f.password.length < 8) return "La contraseña debe tener al menos 8 caracteres.";
  if (new TextEncoder().encode(f.password).length > 72) return "La contraseña es demasiado larga.";
  if (f.password !== f.confirmPassword) return "Las contraseñas no coinciden.";
  return null;
}

const INPUT =
  "w-full px-4 py-3 bg-slate-700 border border-slate-600 text-white rounded-lg focus:ring-2 focus:ring-orange-500 focus:border-transparent outline-none transition-all placeholder-slate-400";

function Shell({ children, title, subtitle }: { children: React.ReactNode; title: string; subtitle?: string }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 px-4 py-8">
      <div className="relative w-full max-w-md">
        <div className="bg-slate-800 rounded-2xl shadow-2xl overflow-hidden border border-slate-700">
          <div className="bg-gradient-to-r from-orange-600 to-amber-600 px-8 py-6 text-center">
            <h1 className="text-2xl font-bold text-white">{title}</h1>
            {subtitle && <p className="text-orange-100 text-sm mt-1">{subtitle}</p>}
          </div>
          <div className="px-8 py-6">{children}</div>
        </div>
      </div>
    </div>
  );
}

export default function ClientRegisterPage() {
  // Se lee una sola vez al montar; el fragmento se limpia en el primer efecto
  const [token] = useState<string | null>(() => readTokenFromHash(window.location.hash));
  const [step, setStep] = useState<Step>(token ? "loading" : "invalid");
  const [workspaceName, setWorkspaceName] = useState<string>("");
  const [form, setForm] = useState<FormState>({
    fullName: "", nit: "", email: "", phoneNumber: "", password: "", confirmPassword: "",
  });
  const [err, setErr] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const looked = useRef(false);

  // Borra el token de la barra de direcciones (y del historial) sin recargar
  useEffect(() => {
    if (window.location.hash) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }, []);

  useEffect(() => {
    if (!token || looked.current) return;
    looked.current = true;
    publicPost("lookup", { token })
      .then(({ ok, data }) => {
        if (ok && data && typeof data.workspaceName === "string") {
          setWorkspaceName(data.workspaceName);
          setStep("form");
        } else {
          setStep("invalid");
        }
      })
      .catch(() => setStep("invalid"));
  }, [token]);

  const onChange = (k: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const problem = validateRegistration(form);
    if (problem) return setErr(problem);
    if (!token) return setStep("invalid");

    setSending(true);
    try {
      const body: Record<string, string> = {
        token,
        fullName: form.fullName.trim(),
        nit: form.nit.trim(),
        password: form.password,
      };
      if (form.email.trim()) body.email = form.email.trim();
      if (form.phoneNumber.trim()) body.phoneNumber = form.phoneNumber.trim();

      const { status, ok, data } = await publicPost("register", body);
      if (ok) {
        setForm((f) => ({ ...f, password: "", confirmPassword: "" }));
        setStep("done");
      } else if (status === 404) {
        setStep("invalid");
      } else if (status === 429) {
        setErr("Demasiados intentos. Espera unos minutos e inténtalo de nuevo.");
      } else {
        setErr(data?.message || "No se pudo completar el registro. Revisa tus datos o contacta al despacho.");
      }
    } catch {
      setErr("No se pudo conectar con el servidor. Inténtalo de nuevo.");
    } finally {
      setSending(false);
    }
  };

  if (step === "invalid") {
    return (
      <Shell title="Enlace no válido">
        <p className="text-slate-300 text-center mb-6">
          Enlace no válido o vencido. Solicita un nuevo enlace de registro al despacho.
        </p>
        <Link
          to="/client/login"
          className="block text-center w-full bg-slate-700 text-white font-semibold py-3 rounded-lg hover:bg-slate-600 transition-all"
        >
          Ir a iniciar sesión
        </Link>
      </Shell>
    );
  }

  if (step === "loading") {
    return (
      <Shell title="Registro de cliente">
        <p className="text-slate-300 text-center">Verificando enlace...</p>
      </Shell>
    );
  }

  if (step === "done") {
    return (
      <Shell title="Registro recibido">
        <p className="text-slate-300 text-center mb-6">
          Tu cuenta está pendiente de aprobación. El despacho la revisará y te avisará cuando puedas iniciar sesión con tu NIT y contraseña.
        </p>
        <Link
          to="/client/login"
          className="block text-center w-full bg-gradient-to-r from-orange-600 to-amber-600 text-white font-semibold py-3 rounded-lg hover:from-orange-700 hover:to-amber-700 transition-all"
        >
          Ir a iniciar sesión
        </Link>
      </Shell>
    );
  }

  return (
    <Shell title="Registro de cliente" subtitle={workspaceName}>
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {err && (
          <div role="alert" className="bg-red-900/30 border border-red-700 text-red-300 px-4 py-3 rounded-lg text-sm">
            {err}
          </div>
        )}
        <div>
          <label htmlFor="reg-fullName" className="block text-sm font-medium text-slate-300 mb-1">Nombre completo *</label>
          <input id="reg-fullName" className={INPUT} value={form.fullName} onChange={onChange("fullName")} maxLength={120} autoComplete="name" required />
        </div>
        <div>
          <label htmlFor="reg-nit" className="block text-sm font-medium text-slate-300 mb-1">NIT *</label>
          <input id="reg-nit" className={INPUT} value={form.nit} onChange={onChange("nit")} maxLength={20} inputMode="text" autoComplete="off" required />
        </div>
        <div>
          <label htmlFor="reg-email" className="block text-sm font-medium text-slate-300 mb-1">Correo electrónico (opcional)</label>
          <input id="reg-email" type="email" className={INPUT} value={form.email} onChange={onChange("email")} maxLength={254} autoComplete="email" />
        </div>
        <div>
          <label htmlFor="reg-phone" className="block text-sm font-medium text-slate-300 mb-1">Teléfono (opcional)</label>
          <input id="reg-phone" type="tel" className={INPUT} value={form.phoneNumber} onChange={onChange("phoneNumber")} maxLength={20} autoComplete="tel" />
        </div>
        <div>
          <label htmlFor="reg-password" className="block text-sm font-medium text-slate-300 mb-1">Contraseña * (mínimo 8 caracteres)</label>
          <input id="reg-password" type="password" className={INPUT} value={form.password} onChange={onChange("password")} autoComplete="new-password" required />
        </div>
        <div>
          <label htmlFor="reg-confirm" className="block text-sm font-medium text-slate-300 mb-1">Confirmar contraseña *</label>
          <input id="reg-confirm" type="password" className={INPUT} value={form.confirmPassword} onChange={onChange("confirmPassword")} autoComplete="new-password" required />
        </div>
        <button
          type="submit"
          disabled={sending}
          className="w-full bg-gradient-to-r from-orange-600 to-amber-600 text-white font-semibold py-3 rounded-lg hover:from-orange-700 hover:to-amber-700 transition-all disabled:opacity-50"
        >
          {sending ? "Enviando..." : "Registrarme"}
        </button>
        <p className="text-xs text-slate-500 text-center">
          Este enlace es personal y solo puede usarse una vez.
        </p>
      </form>
    </Shell>
  );
}
