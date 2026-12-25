/**
 * Загрузчик словаря механик домена games (domains/games/mechanics.json).
 *
 * Данные словаря вынесены в JSON; модуль сохраняет прежний интерфейс
 * MECHANICS / MECHANICS_VERSION для импортеров (src/*, tools/*).
 */

import MECH from "./mechanics.json" with { type: "json" };

export const MECHANICS_VERSION = MECH.version;

export const MECHANICS = MECH.mechanics;
