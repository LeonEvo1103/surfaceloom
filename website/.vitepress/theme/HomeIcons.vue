<template>
  <svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" aria-hidden="true" style="position: absolute">
    <symbol id="loom-github" viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M12 .65a11.65 11.65 0 0 0-3.68 22.7c.59.11.8-.26.8-.56v-2.17c-3.25.7-3.93-1.38-3.93-1.38-.53-1.35-1.3-1.7-1.3-1.7-1.05-.72.08-.71.08-.71 1.17.08 1.79 1.21 1.79 1.21 1.03 1.78 2.72 1.27 3.38.97.1-.75.41-1.26.74-1.55-2.59-.29-5.31-1.29-5.31-5.76 0-1.28.46-2.32 1.2-3.14-.12-.3-.52-1.49.12-3.1 0 0 .98-.31 3.21 1.2a11.1 11.1 0 0 1 5.85 0c2.23-1.51 3.2-1.2 3.2-1.2.64 1.61.24 2.8.12 3.1a4.52 4.52 0 0 1 1.2 3.14c0 4.48-2.73 5.46-5.34 5.75.42.37.8 1.08.8 2.18v3.16c0 .31.2.68.81.56A11.65 11.65 0 0 0 12 .65Z"/></symbol>
    <symbol id="loom-up" viewBox="0 0 24 24"><path d="M5 19 19 5M6 5h13v13"/></symbol>
    <symbol id="loom-arrow" viewBox="0 0 24 24"><path d="M3 12h17m-7-7 7 7-7 7"/></symbol>
    <symbol id="loom-play" viewBox="0 0 24 24"><path d="M6.5 4.2q0-1.6 1.5-.8l13 7.8q1.25.8 0 1.6L8 20.6q-1.5.8-1.5-.8Z" fill="currentColor" stroke="none"/></symbol>
    <symbol id="loom-copy" viewBox="0 0 24 24"><rect x="8" y="8" width="13" height="13" rx="2.4"/><path d="M15.5 5v-.6A1.4 1.4 0 0 0 14 3H5a2 2 0 0 0-2 2v9a1.5 1.5 0 0 0 1.5 1.5H5"/></symbol>
    <symbol id="loom-merge" viewBox="0 0 24 24"><circle cx="6" cy="5" r="2.5"/><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="16" r="2.5"/><path d="M6 7.5v9m0-9c1 5 5 8.5 9.5 8.5"/></symbol>
    <symbol id="loom-star" viewBox="0 0 24 24"><path d="m12 2 3 6.5 7 1-5 5 1.25 7L12 18l-6.25 3.5L7 14.5l-5-5 7-1Z" fill="currentColor" stroke="none"/></symbol>
    <symbol id="loom-wave" viewBox="0 0 24 24"><path d="M1 12h5l3-9 5 18 3.5-12 2 3H23" stroke-width="2"/></symbol>
    <symbol id="loom-replay" viewBox="0 0 24 24"><path d="M3 4v6h6M3.2 10a9 9 0 1 1 .6 6"/></symbol>
    <symbol id="loom-code" viewBox="0 0 24 24"><path d="m6.5 7-5 5 5 5M17.5 7l5 5-5 5M14 4l-4 16"/></symbol>
    <symbol id="loom-monitor" viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="16" rx="3"/><path d="M2 9h20M6 6.5h.1m3 0h.1"/></symbol>
    <symbol id="loom-stack" viewBox="0 0 24 24"><path d="m12 2 10 5-10 5L2 7Zm-10 10 10 5 10-5M2 17l10 5 10-5"/></symbol>
    <symbol id="loom-probe" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5"/><path d="M12 1v4m0 14v4M1 12h4m14 0h4"/></symbol>
    <symbol id="loom-xCircle" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.5"/><path d="m9 9 6 6m-6 0 6-6"/></symbol>
    <symbol id="loom-checkCircle" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.5"/><path d="m8 12 3 3 5-6"/></symbol>
    <symbol id="loom-check" viewBox="0 0 24 24"><path d="m4 12 5 5 11-11"/></symbol>
    <symbol id="loom-agentic" viewBox="0 0 24 24" stroke="none" fill="currentColor"><path d="M10 2Q11 12 21 13 11 14 10 24 9 14 0 13 9 12 10 2M19 0Q20 4 24 5 20 6 19 10 18 6 14 5 18 4 19 0"/></symbol>
    <symbol id="loom-harness" viewBox="0 0 24 24" stroke-width="2"><path d="m12 1 10 6v10l-10 6-10-6V7ZM2 7l10 6 10-6M12 13v10M7 4l10 6v5"/></symbol>
    <symbol id="loom-awesome" viewBox="0 0 24 24" stroke="none" fill="currentColor"><path d="M1 8h22v2.2h-1.2l-1.5 5.3a2 2 0 0 1-1.9 1.5h-3.6a2 2 0 0 1-2-1.6L12.1 12h-.2l-.7 3.4a2 2 0 0 1-2 1.6H5.6a2 2 0 0 1-1.9-1.5L2.2 10.2H1V8Z"/></symbol>
    <symbol id="loom-ai-testing" viewBox="0 0 24 24" stroke-width="2"><path d="M9 3h6M10 3v5.5L5.2 17a2.5 2.5 0 0 0 2.2 3.7h9.2a2.5 2.5 0 0 0 2.2-3.7L14 8.5V3M7.5 14.5h9"/></symbol>
    <symbol id="loom-claude" viewBox="0 0 24 24" stroke-width="2.7" stroke-linecap="square"><path d="M12 2v20M2 12h20M3.3 7l17.4 10M7 3.3l10 17.4M7 20.7 17 3.3M3.3 17 20.7 7"/></symbol>
    <symbol id="loom-mcp" viewBox="0 0 24 24"><path d="m2 11 8.6-8.5a3.1 3.1 0 0 1 4.4 4.4l-8.4 8.4m3-3 6.8-6.8a3.1 3.1 0 0 1 4.4 4.4l-8.5 8.5c-1 1-1 1.6 0 2.6l1.8 1.8M5 14l-1.2 1.2a3.1 3.1 0 0 0 4.4 4.4L17 11"/></symbol>
    <symbol id="loom-glama" viewBox="0 0 24 24" stroke-width="2.4"><path d="M19 6a9 9 0 1 0 2 6h-9m4-3a5 5 0 1 0 0 6"/></symbol>
    <symbol id="loom-orca" viewBox="0 0 32 32" stroke="none" fill="currentColor"><path fill-rule="evenodd" d="M2 20Q5 13 13 12L15 5Q19 6 20 13c5 2 7 1 10-3-1 9-9 13-15 12l-3 4-1-5q-6 2-9-1m6-3q2-3 6-2-1 3-6 2"/></symbol>
    <symbol id="loom-lobehub" viewBox="0 0 32 32" stroke-width="2.2"><rect x="4" y="6" width="24" height="20" rx="6"/><circle cx="12" cy="16" r="2.2" fill="currentColor" stroke="none"/><circle cx="20" cy="16" r="2.2" fill="currentColor" stroke="none"/></symbol>
    <symbol id="loom-anything-llm" viewBox="0 0 32 32"><path d="m15 5-4 13m8-11-5 16m9-14-4 13m-6 5C-3 22 6-2 22 6m-2 20C35 20 25 1 14 5"/></symbol>
    <symbol id="loom-cherry-studio" viewBox="0 0 32 32"><path d="M10 18Q18 15 20 5q-3 8 3 14M19 7q-6 1-9-3 6-1 9 3Z"/><g fill="currentColor"><circle cx="9" cy="21" r="5.5"/><circle cx="23" cy="23" r="5.5"/></g></symbol>
    <symbol id="loom-mastra" viewBox="0 0 32 32" stroke-width="2.3"><circle cx="16" cy="16" r="12"/><path d="M9 20v-8l7 8 7-8v8"/></symbol>
    <symbol id="loom-shield" viewBox="0 0 24 24"><path d="m12 2 9 4-1 9q-1 4-8 7-7-3-8-7L3 6Zm-4 10 3 3 5-6"/></symbol>
    <symbol id="loom-radio" viewBox="0 0 24 24"><circle cx="12" cy="12" r="2"/><path d="M8 7a6 6 0 0 0 0 10m8 0a6 6 0 0 0 0-10M5 4a10 10 0 0 0 0 16m14 0a10 10 0 0 0 0-16"/></symbol>
    <symbol id="loom-terminal" viewBox="0 0 24 24"><path d="m3 5 7 7-7 7m9 0h9"/></symbol>
    <symbol id="loom-spark" viewBox="0 0 24 24"><path d="M9.5 4q1 8 8.5 9-7.5 1-8.5 9Q8 14 1 13q7-1 8.5-9ZM19 1v7m-3.5-3.5h7"/></symbol>
  </svg>
</template>
