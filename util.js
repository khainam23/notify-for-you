"use strict";

/**
 * Common constants & logger for server-2
 */
const DOWN = 0;
const UP = 1;
const PENDING = 2;
const MAINTENANCE = 3;

const log = {
    info: (moduleName, ...args) => console.log(`[${moduleName.toUpperCase()}]`, ...args),
    warn: (moduleName, ...args) => console.warn(`[${moduleName.toUpperCase()}]`, ...args),
    error: (moduleName, ...args) => console.error(`[${moduleName.toUpperCase()}]`, ...args),
    debug: (moduleName, ...args) => console.log(`[${moduleName.toUpperCase()}]`, ...args),
};

module.exports = {
    DOWN,
    UP,
    PENDING,
    MAINTENANCE,
    log,
};
