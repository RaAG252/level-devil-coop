/**
 * Las 40 series del juego, 8 por temática. Cada una tiene 5 salas que retuercen una misma idea,
 * como en Level Devil: la primera enseña el truco y las siguientes castigan haberlo aprendido.
 * Una sala es `recorrido: engaños en orden > final`. Las salas 1–3 son el tutorial (`tutorial.ts`).
 */
import type { LayoutKey, RoomSpec } from './layouts.ts';

const DOORS: Array<[string, string]> = [
  // ═════════ Mazmorra (1–40): el suelo y la puerta mienten ═════════
  ['El suelo', `
    -
    -
    -
    llano: trampilla hoyo-timido trampilla > puerta
    llano: hoyo-que-corre trampilla foso > puerta-con-foso`],
  ['Hoyos inquietos', `
    llano: foso hoyo-que-corre borde-que-cede > puerta
    llano: hoyo-timido hoyo-que-corre > puerta-saltarina
    baja2: hoyo-perseguidor foso hoyo-que-corre > puerta
    llano: hoyo-de-frente aterrizaje > puerta-que-se-hunde
    baja2: hoyo-perseguidor hoyo-de-frente hoyo-timido trampilla > puerta-que-vuelve`],
  ['Ten un poco de fe', `
    baja2: acto-de-fe trampilla hoyo-timido > puerta
    llano: acto-de-poca-fe pincho-corredizo > puerta
    llano: puente-amable acto-de-fe > puerta-con-foso
    baja2: puente-amable acto-de-poca-fe bloque-invisible > puerta-que-se-hunde
    sube2: bloque-invisible acto-de-poca-fe hoyo-timido > puertas-gemelas`],
  ['Confía en tu compañero', `
    llano: juntos-o-nada esperame > puerta
    llano: compuerta boton-traidor > puerta-saltarina
    baja2: muro-a-hombros esperame trampilla > puerta-en-alto
    recado: techo-pesado trampilla > puerta-con-pincho
    baja2: muro-de-pinchos rojo-y-azul > puerta-falsa`],
  ['La puerta no quiere', `
    llano: trampilla foso > puerta-saltarina
    llano: foso trampilla pincho-corredizo > puertas-gemelas
    llano: pincho-sorpresa hoyo-timido > puerta-falsa
    llano: hoyo-que-corre aterrizaje > puerta-mareada
    baja2: pincho-corredizo trampilla hoyo-timido > puerta-giratoria`],
  ['Pinchos tímidos', `
    llano: pincho-sorpresa pincho-vergonzoso pincho-sorpresa > puerta
    baja2: pinchos-cobardes pinchos-rencorosos pincho-corredizo > puerta
    llano: pinchos-cobardes pincho-vergonzoso > puerta-con-pincho
    sube2: pinchos-rencorosos no-saltes pincho-embestida > puerta-saltarina
    llano: pincho-corredizo doble-pincho > puerta-falsa`],
  ['Tú sí, tú no', `
    llano: solo-azul no-saltes solo-azul > puerta
    llano: el-ultimo-paga rojo-y-azul > puerta-indecisa
    llano: solo-rojo solo-azul trampilla > puerta-con-pincho
    baja2: rojo-y-azul el-ultimo-paga solo-azul > puerta-saltarina
    sube2: el-ultimo-paga rojo-y-azul rojo-y-azul > puerta-que-vuelve`],
  ['El techo opina', `
    llano: techo-pesado pincho-sorpresa techo-pesado > puerta
    llano: techo-tonto trampilla > puerta-con-techo
    baja2: no-saltes techo-que-cae techo-pesado > puerta
    baja2: techo-impaciente no-saltes techo-tonto > puerta-falsa
    baja2: techo-impaciente cuchilla-de-techo techo-pesado hoyo-que-corre > puerta-con-techo`],
  // ═════════ Fábrica (41–80): las máquinas te estaban esperando ═════════
  ['Corred', `
    llano: muro-de-pinchos pincho-sorpresa > puerta-con-techo
    sube2: muro-de-pinchos pincho-embestida > puerta-que-se-hunde
    baja2: suelo-que-huye pincho-perseguidor hoyo-que-corre > puerta
    baja2: pincho-perseguidor sierra-perseguidora > puerta-saltarina
    baja2: sierra-perseguidora bloque-invisible muro-de-pinchos > puerta-que-vuelve`],
  ['Sierras dormidas', `
    llano: sierra-patrulla sierra-de-techo > puerta
    baja2: sierra-perseguidora sierra-despierta hoyo-timido > puerta
    baja2: sierra-perseguidora foso sierra-de-techo > puerta-saltarina
    sube2: sierra-de-techo sierra-perseguidora sierra-de-techo hoyo-que-corre > puerta-que-vuelve
    llano: sierra-de-techo trampilla sierra-de-techo > puerta-con-pincho`],
  ['Mecha corta', `
    llano: mecha hoyo-perseguidor > puerta-con-foso
    baja2: mecha no-te-pares hoyo-de-frente > puerta
    baja3: mecha sierra-perseguidora hoyo-de-frente no-te-pares > puerta-que-se-hunde
    baja2: mecha puente-amable no-te-pares trampilla > puertas-gemelas
    sube2: hoyo-perseguidor mecha acto-de-poca-fe > puerta-saltarina`],
  ['Botones sin manual', `
    baja2: boton-inutil boton-traidor > puerta
    llano: compuerta boton-inutil > puerta-saltarina
    caminos-separados: boton-inutil trampilla pincho-vergonzoso hoyo-timido > puerta
    recado: boton-inutil trampilla > puerta-con-foso
    baja2: boton-traidor esperame boton-inutil > puerta-en-alto`],
  ['Plataformas con prisa', `
    llano: barcaza trampilla > puerta
    baja2: plataforma-que-se-hunde plataforma-ansiosa > puerta
    sube2: plataforma-que-se-hunde pincho-corredizo plataforma-ansiosa > puertas-gemelas
    llano: plataforma-ansiosa pincho-sorpresa > puerta-falsa
    baja2: plataforma-ansiosa hoyo-de-frente plataforma-que-se-hunde > puerta-que-se-hunde`],
  ['Relevos', `
    recado: pincho-corredizo sierra-de-techo > puerta-con-foso
    baja2: puente-con-guardia esperame trampilla > puerta-mareada
    caminos-separados: pincho-corredizo sierra-de-techo bloque-invisible > puerta
    recado-y-subida: sierra-de-techo hoyo-timido techo-pesado > puerta-falsa
    caminos-separados: trampilla sierra-de-techo hoyo-que-corre pincho-sorpresa > puerta`],
  ['Prensas', `
    llano: techo-pesado techo-tonto > puerta-con-techo
    llano: piston techo-impaciente > puerta
    sube2: piston techo-pesado sierra-de-techo techo-tonto > puerta-indecisa
    baja2: techo-tonto hoyo-timido techo-impaciente > puerta-con-pincho
    baja2: techo-impaciente pistones-alternos techo-tonto pinchos-rencorosos > puerta-giratoria`],
  ['Turno de noche', `
    baja2: solo-rojo sierra-de-techo rojo-y-azul > puerta-saltarina
    sube2: boton-traidor pincho-perseguidor techo-tonto > puerta-indecisa
    baja2: plataforma-ansiosa techo-pesado el-ultimo-paga > puerta-falsa
    sube3: sierra-de-techo rojo-y-azul pincho-embestida plataforma-que-se-hunde > puerta-con-techo
    baja3: sierra-perseguidora boton-inutil bloque-invisible techo-impaciente pincho-corredizo > puerta-con-techo`],
  // ═════════ Hielo (81–120): frenar era el problema ═════════
  ['Hielo fino', `
    llano: hielo-quebradizo techo-pesado > puerta
    saltos: > puerta
    baja2: puente-amable hielo-quebradizo acto-de-poca-fe pincho-corredizo > puerta-que-se-hunde
    sube2: acto-de-poca-fe hielo-quebradizo hoyo-que-corre > puerta-saltarina
    baja2: placas-de-hielo hoyo-perseguidor trampilla > puerta-con-foso`],
  ['Avalancha', `
    baja2: muro-de-pinchos pincho-sorpresa > puerta
    baja2: muro-de-pinchos suelo-que-huye > puerta-saltarina
    baja3: pincho-perseguidor muro-de-pinchos hoyo-perseguidor > puerta-que-vuelve
    baja2: suelo-que-huye pincho-perseguidor aterrizaje > puerta-con-pincho
    sube2: trampilla muro-de-pinchos hoyo-que-corre > puerta-falsa`],
  ['Viento a favor… o no', `
    llano: viento-en-el-foso techo-pesado > puerta
    baja2: ventisca hoyo-timido viento-en-el-foso > puerta
    sube2: viento-en-el-foso pincho-embestida racha > puertas-gemelas
    baja2: racha hoyo-que-corre ventisca > puerta-mareada
    llano: racha pincho-vergonzoso > puerta-con-pincho`],
  ['La cordada', `
    llano: rojo-y-azul juntos-o-nada > puerta-indecisa
    baja2: muro-a-hombros pista-y-foso solo-rojo > puerta-en-alto
    recado: pista-y-foso trampilla > puerta-con-pincho
    baja3: puente-con-guardia rojo-y-azul esperame el-ultimo-paga > puerta-indecisa
    baja2: el-ultimo-paga juntos-o-nada rojo-y-azul > puerta`],
  ['A cámara lenta', `
    llano: a-camara-lenta trampilla > puerta-con-foso
    sube2: a-camara-lenta hoyo-timido saltito-triste > puerta-mareada
    baja2: saltito-triste a-camara-lenta > puerta-saltarina
    baja2: saltito-triste pinchos-rencorosos a-camara-lenta > puertas-gemelas
    baja3: saltito-triste a-camara-lenta bloque-invisible > puerta-giratoria`],
  ['Sin frenos', `
    llano: pista-y-foso pista-con-pinchos > puerta
    baja2: hielo-quebradizo pincho-corredizo pista-y-foso > puerta-falsa
    llano: pista-con-pinchos hoyo-timido > puerta-con-foso
    sube2: pista-con-pinchos hoyo-que-corre hielo-quebradizo trampilla > puerta-que-vuelve
    baja2: pista-y-foso pincho-vergonzoso pista-con-pinchos > puerta-saltarina`],
  ['Deshielo', `
    torre: > puerta
    caracol-fuera: ventisca pinchos-rencorosos estalactitas > puertas-gemelas
    caminos-separados: trampilla pincho-corredizo hoyo-timido techo-pesado > puerta
    sube3: hielo-quebradizo racha pincho-vergonzoso bloque-invisible > puerta-falsa
    baja3: pista-con-pinchos hoyo-que-corre rojo-y-azul > puerta-saltarina`],
  ['Carámbanos', `
    llano: estalactitas techo-pesado > puerta
    baja2: estalactitas techo-tonto pincho-sorpresa > puerta-saltarina
    baja2: techo-que-cae no-saltes estalactitas > puerta-con-techo
    baja3: techo-impaciente estalactitas no-saltes > puerta-con-techo
    sube2: no-saltes techo-impaciente estalactitas > puerta-falsa`],
  // ═════════ Laboratorio (121–160): cambian las normas ═════════
  ['Arriba es abajo', `
    llano: paseo-por-el-techo trampilla > puerta
    baja2: gravedad-traidora paseo-por-el-techo techo-con-trampa > puerta-que-vuelve
    baja2: techo-con-trampa hoyo-timido > puerta-con-foso
    sube2: hoyo-que-corre techo-con-trampa > puerta-falsa
    baja2: gravedad-traidora pincho-sorpresa paseo-por-el-techo > puerta-saltarina`],
  ['Muelles', `
    llano: piernas-de-muelle pincho-sorpresa > puerta
    baja2: rebotes no-pises-verde > puerta-con-techo
    baja2: piernas-de-muelle trampolin-traidor bloque-invisible > puerta-que-se-hunde
    sube2: saltito-triste piernas-de-muelle > puerta-saltarina
    baja2: rebotes saltito-triste trampolin-traidor > puerta-que-vuelve`],
  ['Alas prestadas', `
    baja2: alas techo-pesado > puerta-con-pincho
    sube2: alas pincho-corredizo pinchos-rencorosos > puerta
    sube2: alas-y-techo acto-de-poca-fe > puerta-falsa
    baja2: alas-y-techo hoyo-timido > puerta-con-pincho
    baja2: alas-y-techo hoyo-que-corre aterrizaje > puertas-gemelas`],
  ['Hipo', `
    llano: hipo aterrizaje > puerta
    baja2: hipo-con-techo pincho-sorpresa > puerta-con-foso
    sube2: hipo-con-techo hoyo-timido hipo > puerta-falsa
    baja2: hipo no-saltes > puerta-saltarina
    baja2: hipo-con-techo rojo-y-azul pincho-corredizo > puerta-giratoria`],
  ['Todo muy rápido', `
    baja2: turbo trampilla > puerta-con-foso
    baja2: muro-de-pinchos turbo > puerta-que-vuelve
    sube2: a-camara-lenta turbo > puerta-saltarina
    baja2: turbo pincho-perseguidor techo-tonto > puerta
    sube3: turbo sierra-perseguidora a-camara-lenta > puerta-mareada`],
  ['Cambio de cuerpo', `
    llano: cambiazo solo-rojo trampilla > puerta
    baja2: cambiazo solo-azul cambiazo techo-pesado > puerta-indecisa
    baja2: rojo-y-azul cambiazo el-ultimo-paga > puerta-con-pincho
    recado-y-subida: pincho-vergonzoso laser hoyo-que-corre > puerta-saltarina
    baja3: cambiazo rojo-y-azul esperame solo-azul > puerta-falsa`],
  ['Rayos', `
    llano: laser trampilla laser-rasante > puerta
    saltos-ida-y-vuelta: > puerta
    baja2: laser-y-foso techo-pesado laser-rasante > puerta-falsa
    baja2: laser-doble hoyo-timido pincho-sorpresa > puerta-saltarina
    baja3: laser-doble pincho-corredizo laser-y-foso bloque-invisible > puertas-gemelas`],
  ['Examen final', `
    caracol-dentro: hoyo-de-frente hipo-con-techo rojo-y-azul > puerta-falsa
    caminos-separados: laser techo-pesado bloque-invisible > puerta
    rodeo-alto: hipo pincho-embestida hoyo-que-corre > puerta-saltarina
    sube3: gravedad-traidora techo-impaciente laser-y-foso el-ultimo-paga > puerta-con-techo
    baja3: paseo-por-el-techo turbo bloque-invisible > puerta-falsa`],
  // ═════════ Infierno (161–200): todo lo aprendido, en tu contra ═════════
  ['Persecuciones', `
    baja2: muro-de-pinchos hoyo-perseguidor > puerta-con-pincho
    caracol-fuera: hoyo-perseguidor sierra-perseguidora techo-impaciente > puerta
    baja3: muro-de-pinchos pincho-perseguidor hoyo-perseguidor hoyo-de-frente > puerta-que-vuelve
    sube2: sierra-perseguidora pincho-perseguidor hoyo-de-frente > puerta-saltarina
    baja3: suelo-que-huye muro-de-pinchos pincho-embestida > puerta-falsa`],
  ['Espejos', `
    baja2: espejismo trampilla pincho-sorpresa > puerta-con-foso
    baja2: espejo-y-foso hoyo-timido techo-tonto > puerta-saltarina
    baja2: espejismo pincho-corredizo espejo-quebradizo > puerta-que-se-hunde
    baja3: espejo-y-sierra hoyo-que-corre espejismo pinchos-rencorosos > puerta-que-vuelve
    sube2: espejo-en-el-aire techo-pesado > puerta-falsa`],
  ['Fe ciega', `
    baja2: acto-de-poca-fe puente-amable techo-pesado > puertas-gemelas
    sube2: bloque-invisible acto-de-fe pincho-corredizo > puerta-que-se-hunde
    torre: > puerta
    baja3: puente-amable acto-de-poca-fe plataforma-que-se-hunde bloque-invisible > puerta-falsa
    sube3: acto-de-poca-fe hoyo-que-corre puente-amable bloque-invisible hoyo-timido > puerta-que-vuelve`],
  ['Divide y perderás', `
    caminos-separados: techo-pesado hoyo-que-corre trampilla > puerta
    recado-y-subida: bloque-invisible sierra-de-techo pinchos-rencorosos > puerta-en-alto
    caminos-separados: sierra-de-techo bloque-invisible techo-pesado pincho-vergonzoso > puerta
    baja3: el-ultimo-paga esperame rojo-y-azul cambiazo > puerta-indecisa
    sube3: rojo-y-azul el-ultimo-paga esperame solo-rojo > puerta-mareada`],
  ['Normas del diablo', `
    baja3: hipo espejismo turbo > puerta-saltarina
    baja2: piernas-de-muelle hipo-con-techo espejo-y-foso > puerta-mareada
    baja3: a-camara-lenta pincho-perseguidor espejo-quebradizo hoyo-que-corre > puertas-gemelas
    rodeo-bajo: turbo espejismo hipo-con-techo > puerta-indecisa
    sube3: hipo espejo-en-el-aire saltito-triste > puerta-falsa`],
  ['Techo de fuego', `
    baja2: techo-impaciente colmillos techo-tonto > puerta-con-techo
    baja3: techo-tonto no-saltes sierra-de-techo techo-pesado > puerta-saltarina
    sube3: ola-de-pinchos techo-impaciente guillotina no-saltes > puerta-falsa
    caracol-dentro: techo-impaciente marea-de-fuego techo-pesado sierra-de-techo > puerta-con-pincho
    baja3: techo-tonto techo-impaciente techo-pesado colmillos hoyo-que-corre > puerta-con-techo`],
  ['Puertas del infierno', `
    baja3: pincho-corredizo hoyo-de-frente rojo-y-azul techo-tonto > puertas-gemelas
    sube3: hoyo-timido sierra-de-techo pinchos-rencorosos bloque-invisible > puerta-mareada
    caracol-dentro: techo-impaciente hoyo-que-corre el-ultimo-paga pincho-embestida > puerta-falsa
    sube3: rojo-y-azul pincho-perseguidor techo-tonto hoyo-que-corre pincho-corredizo > puerta-que-vuelve
    baja3: bloque-invisible acto-de-poca-fe techo-pesado hoyo-timido pincho-vergonzoso > puerta-giratoria`],
  ['El diablo cooperativo', `
    baja3: muro-de-pinchos rojo-y-azul espejismo techo-impaciente > puerta-saltarina
    caracol-fuera: hoyo-que-corre sierra-perseguidora bloque-invisible pincho-embestida > puerta-que-se-hunde
    rodeo-alto: hipo pinchos-rencorosos rojo-y-azul > puerta-mareada
    sube3: hoyo-perseguidor techo-impaciente cambiazo pinchos-rencorosos hoyo-timido > puertas-gemelas
    baja3: hoyo-de-frente techo-impaciente rojo-y-azul espejismo bloque-invisible hoyo-que-corre > puerta-giratoria`],
];

export interface Door {
  name: string;
  /** null: sala del tutorial, hecha a mano. */
  rooms: Array<RoomSpec | null>;
}

export const DOOR_LIST: Door[] = DOORS.map(([name, text]) => {
  const rooms = text.trim().split('\n').map((line): RoomSpec | null => {
    if (line.trim() === '-') return null;
    const [layout, rest] = line.trim().split(':');
    const [gags, ending] = rest.split('>');
    return { layout: layout as LayoutKey, gags: gags.trim().split(/\s+/).filter(Boolean), ending: ending.trim() };
  });
  if (rooms.length !== 5) throw new Error(`La serie «${name}» debe tener 5 salas.`);
  return { name, rooms };
});
