# `src/agent` — mapa del módulo

Aida (analista virtual de Audita). Todo lo que hace el agente vive aquí,
agrupado por responsabilidad. Cada subcarpeta tiene **una** tarea.

```
src/agent/
├── agent.service.ts          Orquestador: loop del agente, llamadas al LLM,
│                             validación de la respuesta y reintento de corrección.
├── auto-resume.service.ts    Background: reanuda chats humans tras timeout.
│
├── llm/
│   └── client.ts             Cliente Anthropic/MiniMax, modelo y timeouts.
│                             (configuración del LLM, sin estado)
│
├── state/
│   └── session.ts            Sesiones en memoria: `sessions`, `conversations`,
│                             tipos `SessionData` y `SessionScope`.
│
├── db/
│   └── db.service.ts         Pool MSSQL (persistencia de chats y memoria).
│
├── tools/
│   ├── tools.ts              Esquemas (`input_schema`) de las tools que el
│   │                         modelo puede invocar.
│   └── executor.ts           Ejecuta la tool pedida y devuelve el JSON.
│
├── prompt/
│   └── system.ts             Construye el prompt de sistema + validadores
│                             (filtros activos, cifras sin verificar).
│
├── scope/
│   ├── data-scope.ts         Qué datos TIENE Audita (entidades consultables)
│   │                         y detección de consultas fuera de alcance.
│   └── hospital-scope.ts     A qué hospitals tiene acceso el usuario
│                             (multi-tenant): resuelve y recorta por alcance.
│
└── nlu/
    ├── intent.ts             Detecta la intención del mensaje (comparativa sin
    │                         métrica declarada → menú de métricas).
    └── exactitud.ts          Verifica que la respuesta entregue EXACTAMENTE
                              lo que el usuario pidió.
```

## Reglas de la casa

- **El prompt no es la única defensa.** `scope/` y `nlu/` son detectores
  deterministas que corrigen al modelo cuando se pasa. Si añades una regla
  de negocio, va en código, no sólo en el prompt.
- **`tools.ts` no ejecuta nada.** Sólo describe. La ejecución vive en
  `executor.ts`.
- **El token JWT nunca se loguea ni se devuelve** al usuario. Vive sólo en
  `state/session.ts` (en memoria).
- Los `*.spec.ts` van pegados al archivo que prueban. `jest` los corre todos
  (`rootDir: src`).

## Nota sobre nombres

Antes los dos alcances se llamaban `scope.ts` y `alcance.ts`, lo que era
ambiguo. Ahora:

| Concepto | Archivo | Significado |
|---|---|---|
| Alcance de **datos** | `scope/data-scope.ts` | Qué entidades existen en Audita. |
| Alcance **hospitalario** | `scope/hospital-scope.ts` | Qué hospitals ve el usuario. |
