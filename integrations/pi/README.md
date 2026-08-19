# Pi adapter status

Pi is the best candidate for Hoop's first native terminal adapter because its extension API can observe input, tool, and agent lifecycle events and can render interactive UI.

The v0.1 core is ready to reuse. A Pi extension should:

1. call the same mission and direction operations;
2. expose `hoop_check_direction` as a tool;
3. render Stay / Compare / Ignore through Pi's native UI;
4. persist only the shared Hoop state;
5. fail open when the extension errors.

Do not fork or duplicate the direction engine inside the extension.
