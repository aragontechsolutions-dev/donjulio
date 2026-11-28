#!/usr/bin/env node
/**
 * Endpoints de la API que ninguna pantalla usa.
 *
 *   pnpm check:endpoints
 *
 * Nació de encontrar tres veces seguidas una capacidad que existía en la API
 * y no tenía puerta en el panel: las entradas de stock de productos, editar
 * insumos y elegirle el proveedor a un insumo. Las tres aparecieron cuando
 * alguien las necesitó, no antes.
 *
 * No todo lo que lista está mal: un webhook lo llama el proveedor de pagos,
 * no el navegador. Lo que hay que mirar es si lo que aparece es eso, o una
 * pantalla que falta.
 *
 * El emparejamiento es por texto, así que puede fallar en los dos sentidos:
 * sirve para mirar la lista, no para fallar un build.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const raiz = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const archivos = (dir, ext) => {
  const out = [];
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (e === "node_modules" || e === "dist") continue;
    if (statSync(p).isDirectory()) out.push(...archivos(p, ext));
    else if (ext.some((x) => e.endsWith(x))) out.push(p);
  }
  return out;
};

// 1. Rutas declaradas en la API.
const rutas = [];
for (const f of archivos(join(raiz, "apps/api/src"), [".ts"])) {
  const src = readFileSync(f, "utf8");
  // @Controller("x") ... @Get("y")
  const ctrlRe = /@Controller\(\s*["'`]([^"'`]*)["'`]\s*\)[\s\S]*?(?=\n@Controller|\n@Module|$)/g;
  let m;
  while ((m = ctrlRe.exec(src))) {
    const base = m[1];
    const cuerpo = m[0];
    const mRe = /@(Get|Post|Patch|Put|Delete)\(\s*(?:["'`]([^"'`]*)["'`])?\s*\)/g;
    let mm;
    while ((mm = mRe.exec(cuerpo))) {
      const sub = mm[2] ?? "";
      const full = "/" + [base, sub].filter(Boolean).join("/");
      rutas.push({ metodo: mm[1].toUpperCase(), ruta: full, archivo: f.replace(raiz + "/", "") });
    }
  }
}

// 2. Todo lo que los frontends le piden a la API.
let frontend = "";
for (const app of ["apps/web/src", "apps/pwa-mozo/src"]) {
  for (const f of archivos(join(raiz, app), [".ts", ".tsx"])) frontend += readFileSync(f, "utf8");
}

/**
 * Dos preguntas distintas sobre una ruta:
 *   1. ¿Aparece el camino en algún lado del panel o la PWA?
 *   2. ¿Aparece llamado con **este** método?
 *
 * Hacen falta las dos. Mirar sólo el camino dejó pasar `PUT /admin/recetas/:id`
 * —no había pantalla de edición, pero el panel pedía el costeo de la misma
 * receta y el camino coincidía—. Mirar sólo el verbo da falsos positivos,
 * porque no todo pasa por `api.get(...)`: hay `api.upload` para los archivos y
 * `fetch` directo en las páginas públicas y en las descargas.
 *
 * Por eso se informan por separado: lo que no aparece de ninguna forma es
 * sospechoso de verdad; lo que aparece con otro verbo hay que mirarlo a ojo.
 */
const VERBO = {
  GET: ["get", "fetch"],
  POST: ["post", "upload", "fetch"],
  PATCH: ["patch", "fetch"],
  PUT: ["put", "fetch"],
  DELETE: ["del", "fetch"],
};

const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Tramos fijos del camino, en orden, dentro de una misma llamada. */
const caminoRe = (ruta) =>
  ruta
    .split("/")
    .filter(Boolean)
    .filter((p) => !p.startsWith(":"))
    .map(esc)
    .join("[^\"'`\\n]*");

const apareceElCamino = (ruta) => {
  const re = caminoRe(ruta);
  return re === "" ? true : new RegExp(re).test(frontend);
};

const apareceConSuVerbo = (metodo, ruta) => {
  const camino = caminoRe(ruta);
  if (camino === "") return true;
  return VERBO[metodo].some((v) =>
    new RegExp(`\\b${v}\\s*(?:<[^>]*>)?\\s*\\(\\s*[^;]{0,80}?${camino}`).test(frontend),
  );
};

const sinRastro = rutas.filter((r) => !apareceElCamino(r.ruta));
const otroVerbo = rutas.filter(
  (r) => apareceElCamino(r.ruta) && !apareceConSuVerbo(r.metodo, r.ruta),
);

const porArchivo = (lista) => {
  const m = {};
  for (const r of lista) (m[r.archivo] ??= []).push(`${r.metodo} ${r.ruta}`);
  return m;
};

const imprimir = (titulo, lista, nota) => {
  console.log(`\n${titulo}: ${lista.length}`);
  if (nota && lista.length) console.log(`  ${nota}`);
  for (const [f, rs] of Object.entries(porArchivo(lista)).sort()) {
    console.log("\n" + f);
    for (const r of rs) console.log("   " + r);
  }
};

console.log(`Rutas en la API: ${rutas.length}`);
imprimir(
  "Sin rastro en el panel ni en la PWA",
  sinRastro,
  "Un webhook o un endpoint de configuración es esperable acá; una pantalla que falta, no.",
);
imprimir(
  "El camino se usa, pero nunca con este método",
  otroVerbo,
  "Suele ser una acción sin botón: se lee el recurso pero no se edita ni se borra.",
);
