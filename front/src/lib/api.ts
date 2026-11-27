import axios from "axios";

// Normaliza la baseURL y evita errores si alguien configuró /api/admin o /api/client
function computeBaseUrl(): string {
  // Ruta relativa para aprovechar el proxy de nginx
  // Esto permite acceder desde cualquier IP/dominio
  const raw = (import.meta as any).env?.VITE_API_URL ?? "/api";
  // quita espacios y barras finales
  let url = String(raw).trim().replace(/\/$/, "");
  // si accidentalmente pusieron /api/admin o /api/client, normaliza de nuevo a /api
  url = url.replace(/(\/api)\/(admin|client|employee)(?=\/|$)/, "$1");
  return url;
}

// Función para obtener el workspace actual del localStorage
function getCurrentWorkspace(): string | null {
  const consolidated = localStorage.getItem('consolidatedView');
  if (consolidated === 'true') return 'all';
  return localStorage.getItem('currentWorkspace');
}

const baseURL = computeBaseUrl();
console.log("API baseURL:", baseURL);

const api = axios.create({
  baseURL,
  headers: { 'Content-Type': 'application/json' }
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("token");
  if (token) config.headers.Authorization = `Bearer ${token}`;

  // Agregar header de workspace
  const workspace = getCurrentWorkspace();
  if (workspace) config.headers['X-Workspace'] = workspace;

  return config;
});

api.interceptors.response.use(
  (r) => r,
  (err) => {
    // Solo redirigir a login si es 401 Y no estamos ya en una página de login
    const isLoginPage = window.location.pathname.includes('/login') ||
                        window.location.pathname.includes('/register');

    if (err?.response?.status === 401 && !isLoginPage) {
      localStorage.removeItem("token");
      localStorage.removeItem("user");
      window.location.href = "/login";
    }
    return Promise.reject(err);
  }
);

export default api;
