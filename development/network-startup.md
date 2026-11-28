# Chromium network startup observation

The pinned Cosmos 3.6 renderer can emit `ResizeObserver loop completed with undelivered notifications` during initial WebGL startup. The warning reproduced with both a backend example and pasted SBML, before equation expansion or interaction. The graph remained visible and resized correctly.

Instrumentation isolated the notification to Cosmos registering another observer on the canvas while Luma's first canvas observer delivery was still in progress. A diagnostic one-frame delay before that registration eliminated the warning for both inputs and preserved viewport resizing. Scoped canvas dimensions, containment, and delaying Graphvis's first scene upload did not fix it.

The application does not suppress browser errors or patch global observers. The dependency is unchanged. An upstream fix should defer the registration and verify both source paths, drawing-buffer pixel ratios, and repeated viewport resizing.
