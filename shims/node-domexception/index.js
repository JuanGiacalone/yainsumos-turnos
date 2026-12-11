// Node >= 17 trae DOMException como global. fetch-blob (dependencia transitiva
// de googleapis) importa este paquete; le damos el nativo en vez del paquete
// deprecado, con la misma interfaz (constructor (message, name)).
const DOMException = globalThis.DOMException;

module.exports = DOMException;
module.exports.DOMException = DOMException;
module.exports.default = DOMException;
