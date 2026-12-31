/**
 * Las 40 series del juego, 8 por temática. Cada una tiene 5 salas que retuercen una misma idea,
 * como en Level Devil: la primera enseña el truco y las siguientes castigan haberlo aprendido.
 * Una sala es `recorrido: engaños en orden > final`; `+cuerda` los ata. Las salas 1–3 son el tutorial (`tutorial.ts`).
 */
import type { LayoutKey, RoomSpec } from './layouts.ts';

const DOORS: Array<[string, string]> = [
  // ═════════ Mazmorra (1–40): el suelo miente y hacen falta dos ═════════
  ['El suelo', `
    -
    -
    -
    llano: borde-que-cede trampilla > puerta
    llano: foso hoyo-que-corre borde-que-cede > puerta`],
  ['Uno encima de otro', `
    llano: totem trampilla > puerta
    llano: muro-a-hombros pincho-sorpresa > puerta
    baja2: totem-andante hoyo-timido > puerta-con-pincho
    llano: llave-en-alto foso > puerta-saltarina
    baja2: totem muro-a-hombros borde-que-cede > puerta-en-alto`],
  ['Yo lo sujeto', `
    llano: esperame doble-pincho > puerta
    guia: trampilla > puerta
    llano: compuerta boton-traidor > puerta-saltarina
    guia: pincho-sorpresa > puerta-con-pincho
    baja2: boton-caliente borde-que-cede puente-con-guardia > puerta-con-foso`],
  ['Rojo no, azul sí', `
    llano: puente-rojo aterrizaje > puerta
    llano: barrera-azul solo-rojo > puerta-con-pincho
    baja2: barrera-roja solo-azul boton-inutil > puerta
    llano: puente-azul el-ultimo-paga > puerta-indecisa
    sube2: puente-rojo solo-azul solo-rojo > puerta-saltarina`],
  ['Cajas', `
    llano: caja-escalon borde-que-cede > puerta
    llano: caja-puente > puerta-con-foso
    llano: caja-al-boton pincho-sorpresa > puerta
    baja2: caja-y-hombros puente-amable > puerta-saltarina
    montacargas: foso > puerta-con-pincho`],
  ['Dos cerrojos', `
    sala-abierta: pincho-sorpresa > puerta
    sala-abierta: foso hoyo-timido > puerta-con-pincho
    recado: techo-tonto trampilla > puerta-con-foso
    sala-abierta: pincho-vergonzoso borde-que-cede > puerta
    sala-abierta: doble-pincho techo-pesado > puerta-falsa`],
  ['La puerta no quiere', `
    llano: doble-pincho foso > puerta-mareada
    baja2: juntos-o-nada no-saltes pincho-corredizo > puertas-gemelas
    sala-abierta: pincho-corredizo boton-inutil > puerta-falsa
    dos-mitades: foso pincho-vergonzoso > puerta-saltarina
    torre-de-relevos: > puerta-giratoria`],
  ['Palancas', `
    llano: palanca-de-vuelta aterrizaje > puerta
    llano: esclusa pincho-vergonzoso > puerta-con-pincho
    baja2: palanca-mentirosa pincho-sorpresa > puerta-saltarina
    torre-de-relevos: > puerta
    baja2: palanca-de-vuelta esclusa solo-rojo > puerta-falsa`],
  // ═════════ Fábrica (41–80): máquinas para dos ═════════
  ['Montacargas', `
    montacargas: borde-que-cede > puerta
    montacargas: techo-pesado > puerta-con-foso
    llano: cajon-entre-dos sierra-de-techo > puerta-con-pincho
    montacargas: borde-que-cede pincho-vergonzoso > puerta-que-se-hunde
    sube2: cajon-puente sierra-patrulla > puerta-con-techo`],
  ['Sierras dormidas', `
    llano: sierra-patrulla sierra-de-techo > puerta-con-foso
    dos-mitades: sierra-de-techo foso pincho-sorpresa > puerta-con-pincho
    baja2: sierra-perseguidora sierra-despierta > puerta-saltarina
    sala-abierta: sierra-de-techo sierra-despierta > puerta-con-techo
    baja2: sierra-perseguidora boton-caliente sierra-de-techo > puerta-que-vuelve`],
  ['Torre de relevos', `
    torre-de-relevos: > puerta-con-pincho
    sube2: cadena-de-relevos sierra-despierta > puerta
    torre-de-relevos: > puerta-que-cae
    recado-y-subida: hoyo-timido techo-tonto > puerta-falsa
    torre-de-relevos: > puerta-con-pincho`],
  ['Mecha corta', `
    montacargas: mecha > puerta-con-foso
    baja2: mecha boton-caliente no-te-pares > puerta-que-se-hunde
    huida-abajo: > puerta
    baja2: salto-a-la-vez mecha hoyo-de-frente > puertas-gemelas
    huida-arriba: > puerta-con-pincho`],
  ['La cabina', `
    guia: techo-que-cae > puerta-con-foso
    guia: pincho-vergonzoso > puerta-con-foso
    caminos-separados: boton-inutil trampilla pincho-vergonzoso hoyo-timido > puerta
    guia: sierra-de-techo > puerta-con-techo
    guia: pincho-corredizo > puerta-con-pincho`],
  ['Prensas', `
    llano: piston totem-andante > puerta-con-techo
    baja2: techo-impaciente palanca-mentirosa > puerta-con-pincho
    dos-mitades: techo-pesado trampilla piston > puerta-con-techo
    sube2: pistones-alternos techo-tonto techo-pesado > puerta-indecisa
    montacargas: cuchilla-de-techo > puerta-con-techo`],
  ['Todos a bordo', `
    llano: barcaza salto-a-la-vez > puerta-con-foso
    baja2: plataforma-que-se-hunde plataforma-ansiosa > puerta-falsa
    puente-vivo: > puerta-con-pincho
    sube2: cadena-de-relevos plataforma-ansiosa > puertas-gemelas
    saltos-ida-y-vuelta: > puerta`],
  ['Turno de noche', `
    sala-abierta: sierra-despierta trampilla > puerta-saltarina
    sala-abierta: sierra-patrulla piston > puerta-con-techo
    guia: bloque-invisible > puerta-falsa
    dos-mitades: boton-traidor sierra-de-techo solo-azul pincho-sorpresa > puerta-falsa
    baja3: muro-de-pinchos llave-y-cerradura bloque-invisible pincho-perseguidor > puerta-con-techo`],
  // ═════════ Hielo (81–120): atados y resbalando ═════════
  ['La cordada', `
    llano+cuerda: foso trampilla > puerta
    baja2+cuerda: hoyo-timido pincho-corredizo > puerta-con-foso
    baja2+cuerda: hoyo-que-corre puente-azul > puerta-saltarina
    sube2+cuerda: pista-y-foso pincho-sorpresa > puerta-con-pincho
    baja2+cuerda: hielo-quebradizo techo-pesado > puerta-que-se-hunde`],
  ['Sin frenos', `
    llano: pista-y-foso pista-con-pinchos > puerta
    montacargas: hielo-quebradizo > puerta-con-foso
    sube2: hielo-quebradizo caja-puente > puerta-saltarina
    baja2: placas-de-hielo pista-con-pinchos totem > puerta-falsa
    sala-abierta: pista-con-pinchos hielo-quebradizo > puerta-falsa`],
  ['Avalancha', `
    baja2: muro-de-pinchos pincho-sorpresa > puerta-saltarina
    huida-abajo: > puerta-con-foso
    baja2: suelo-que-huye aterrizaje > puerta-falsa
    huida-abajo: > puerta-saltarina
    baja3: muro-de-pinchos suelo-que-huye aterrizaje > puerta-con-pincho`],
  ['Puente vivo', `
    puente-vivo: > puerta-con-foso
    baja2: puente-con-guardia acto-de-poca-fe > puerta-con-pincho
    puente-vivo: > puerta-saltarina
    baja2: cadena-de-relevos acto-de-fe > puerta-con-foso
    baja3: puente-con-guardia acto-de-fe cadena-de-relevos > puerta-falsa`],
  ['Viento a favor… o no', `
    baja2: viento-en-el-foso hoyo-timido solo-rojo > puerta-con-foso
    baja2: ventisca caja-al-boton viento-en-el-foso > puerta
    saltos: > puerta
    sube2: racha totem-andante > puertas-gemelas
    baja3: ventisca solo-azul racha viento-en-el-foso > puerta-mareada`],
  ['Llaves heladas', `
    llano: llave-y-cerradura pista-con-pinchos > puerta-con-pincho
    baja2: de-mano-en-mano pincho-vergonzoso > puerta-saltarina
    sala-abierta: estalactitas placas-de-hielo > puerta-que-se-hunde
    sube2: llave-en-alto hielo-quebradizo bloque-invisible > puerta-falsa
    baja2: de-mano-en-mano solo-azul llave-y-cerradura > puerta-que-vuelve`],
  ['A cámara lenta', `
    llano: a-camara-lenta doble-pincho > puerta-con-foso
    sube2: saltito-triste a-camara-lenta esperame > puerta-mareada
    baja2+cuerda: saltito-triste pincho-corredizo > puertas-gemelas
    torre-de-relevos: > puerta-que-cae
    baja3: a-camara-lenta barrera-roja saltito-triste > puerta-falsa`],
  ['Carámbanos', `
    sala-abierta: estalactitas techo-tonto > puerta-con-techo
    dos-mitades: no-saltes borde-que-cede estalactitas > puerta-que-se-hunde
    guia: techo-que-cae > puerta-con-foso
    recado: estalactitas no-saltes > puerta-con-techo
    baja3: no-saltes estalactitas palanca-mentirosa techo-impaciente > puerta-falsa`],
  // ═════════ Laboratorio (121–160): cambian las normas ═════════
  ['Arriba es abajo', `
    llano: paseo-por-el-techo aterrizaje > puerta-con-foso
    baja2: techo-con-trampa barrera-azul > puerta-saltarina
    baja2: gravedad-traidora paseo-por-el-techo > puerta-con-pincho
    sube2: puente-rojo techo-con-trampa > puerta-falsa
    baja2: gravedad-traidora techo-con-trampa pincho-embestida > puerta-con-pincho`],
  ['Muelles', `
    baja2: caja-escalon piernas-de-muelle > puerta-con-pincho
    caminos-separados: no-pises-verde trampolin-traidor doble-pincho borde-que-cede > puerta
    sube2: trampolin-traidor piernas-de-muelle > puerta-saltarina
    sala-abierta: no-pises-verde trampolin-traidor > puerta-con-foso
    baja2: rebotes trampolin-traidor saltito-triste > puerta-que-vuelve`],
  ['Alas prestadas', `
    baja2: alas pincho-corredizo > puerta-con-pincho
    sube2: alas-y-techo totem > puerta-falsa
    dos-mitades: laser doble-pincho pincho-vergonzoso borde-que-cede > puerta-mareada
    baja2: alas-y-techo hoyo-que-corre aterrizaje > puertas-gemelas
    baja2: alas-y-techo solo-azul alas > puerta-que-se-hunde`],
  ['Hipo', `
    llano: hipo aterrizaje > puerta-con-foso
    baja2: hipo-con-techo pincho-vergonzoso > puerta-saltarina
    sube2+cuerda: hipo trampilla > puerta-con-pincho
    baja2: hipo-con-techo boton-caliente hipo > puerta-falsa
    baja3: hipo hipo-con-techo pincho-sorpresa > puerta-que-vuelve`],
  ['Cambio de cuerpo', `
    llano: cambiazo solo-rojo boton-inutil > puerta-con-pincho
    baja2: cambiazo barrera-roja boton-inutil > puerta-con-foso
    caminos-separados: laser doble-pincho bloque-invisible > puerta
    baja2: cambiazo el-ultimo-paga puente-azul > puerta-con-pincho
    baja3: cambiazo rojo-y-azul esperame > puerta-indecisa`],
  ['Rayos', `
    baja2: laser laser-rasante caja-al-boton > puerta-con-pincho
    guia: laser-rasante > puerta-falsa
    baja2: laser-y-foso esclusa > puerta-falsa
    montacargas: laser-rasante > puerta-con-pincho
    dos-mitades: laser-doble laser boton-inutil bloque-invisible > puerta-con-pincho`],
  ['Todo muy rápido', `
    baja2: turbo hoyo-timido > puerta-con-foso
    huida-arriba: > puerta-con-pincho
    baja2+cuerda: turbo borde-que-cede > puerta-saltarina
    sube2: muro-de-pinchos turbo > puerta-con-foso
    huida-abajo: > puerta-falsa`],
  ['Examen final', `
    torre-de-relevos: > puerta-con-pincho
    dos-mitades: laser-doble pincho-corredizo foso solo-rojo > puerta-falsa
    puente-vivo: > puerta-que-se-hunde
    recado-y-subida: laser-y-foso doble-pincho pincho-vergonzoso > puerta-saltarina
    baja3: gravedad-traidora solo-azul turbo cajon-puente > puerta-falsa`],
  // ═════════ Infierno (161–200): todo lo aprendido, en vuestra contra ═════════
  ['La marea sube', `
    huida-arriba: > puerta-saltarina
    caracol-fuera: hoyo-perseguidor marea-de-fuego sierra-perseguidora > puerta-con-foso
    huida-arriba: > puerta-con-foso
    baja3: marea-de-fuego pincho-perseguidor salto-a-la-vez hoyo-perseguidor > puerta-que-se-hunde
    huida-arriba: > puerta-falsa`],
  ['Espejos', `
    baja2: espejismo aterrizaje pincho-perseguidor > puerta-con-foso
    baja3: espejo-y-foso caja-puente espejo-quebradizo > puerta-saltarina
    dos-mitades: pinchos-cobardes laser pincho-corredizo solo-rojo > puerta-falsa
    sube3: espejo-y-sierra solo-rojo espejismo pinchos-rencorosos > puerta-que-vuelve
    baja3: espejo-en-el-aire espejo-y-foso totem-andante techo-impaciente > puertas-gemelas`],
  ['La cadena', `
    baja2+cuerda: sierra-perseguidora foso pincho-vergonzoso > puerta-falsa
    sube3+cuerda: puente-rojo techo-pesado hoyo-que-corre pincho-sorpresa > puerta-con-pincho
    baja3+cuerda: hoyo-de-frente solo-azul sierra-de-techo doble-pincho > puerta-que-se-hunde
    huida-abajo: > puertas-gemelas
    baja3+cuerda: pincho-perseguidor pincho-embestida hoyo-que-corre doble-pincho > puerta-saltarina`],
  ['Divide y perderás', `
    dos-mitades: hoyo-que-corre techo-pesado doble-pincho boton-inutil > puerta-con-techo
    caminos-separados: sierra-de-techo bloque-invisible techo-pesado pincho-vergonzoso > puerta
    recado-y-subida: bloque-invisible sierra-de-techo pinchos-rencorosos > puerta-en-alto
    dos-mitades: pinchos-rencorosos bloque-invisible no-saltes sierra-de-techo > puerta-mareada
    caminos-separados: trampilla laser hoyo-que-corre pincho-sorpresa > puerta`],
  ['Fe ciega', `
    baja3: acto-de-poca-fe puente-amable no-saltes aterrizaje > puerta-falsa
    torre: > puerta
    sube3: bloque-invisible acto-de-fe palanca-de-vuelta pincho-corredizo > puerta-que-se-hunde
    guia: colmillos > puerta-con-foso
    baja3: puente-amable acto-de-poca-fe plataforma-que-se-hunde bloque-invisible hoyo-timido > puerta-que-vuelve`],
  ['Normas del diablo', `
    baja3: hipo espejismo turbo > puerta-saltarina
    baja3: espejo-y-foso solo-rojo piernas-de-muelle doble-pincho > puerta-mareada
    huida-arriba: > puertas-gemelas
    rodeo-bajo: turbo espejismo hipo-con-techo > puerta-indecisa
    sube3: gravedad-traidora espejo-en-el-aire barrera-azul > puerta-falsa`],
  ['Techo de fuego', `
    baja2: techo-impaciente colmillos llave-en-alto > puerta-con-techo
    dos-mitades: guillotina techo-pesado no-saltes trampilla > puerta-con-techo
    sube3: ola-de-pinchos techo-impaciente guillotina boton-caliente > puerta-falsa
    caracol-dentro: techo-tonto marea-de-fuego totem colmillos > puerta-con-pincho
    sala-abierta: techo-tonto techo-impaciente > puerta-con-techo`],
  ['El diablo cooperativo', `
    baja3: muro-de-pinchos espejismo solo-rojo puente-azul > puerta-saltarina
    torre-de-relevos: > puerta-que-cae
    huida-abajo: > puerta-que-cae
    dos-mitades: hoyo-timido bloque-invisible pincho-vergonzoso solo-rojo > puerta-falsa
    baja3+cuerda: techo-pesado totem-andante pincho-perseguidor foso hoyo-que-corre pincho-sorpresa > puerta-saltarina`],
];

export interface Door {
  name: string;
  /** null: sala del tutorial, hecha a mano. */
  rooms: Array<RoomSpec | null>;
}

export const DOOR_LIST: Door[] = DOORS.map(([name, text]) => {
  const rooms = text.trim().split('\n').map((line): RoomSpec | null => {
    if (line.trim() === '-') return null;
    const [where, rest] = line.trim().split(':');
    const [layout, rope] = where.split('+');
    const [gags, ending] = rest.split('>');
    return { layout: layout as LayoutKey, ...(rope ? { rope: true } : {}), gags: gags.trim().split(/\s+/).filter(Boolean), ending: ending.trim() };
  });
  if (rooms.length !== 5) throw new Error(`La serie «${name}» debe tener 5 salas.`);
  return { name, rooms };
});
