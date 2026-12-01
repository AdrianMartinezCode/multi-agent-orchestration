import { configure } from "@testing-library/react";

// The whole suite runs in parallel; give findBy* more than the 1 s default under load.
configure({ asyncUtilTimeout: 5000 });
