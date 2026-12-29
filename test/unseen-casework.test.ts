import { compile } from "../src/index.ts";
import casework from "./apps/casework.ts";
import { nothingUnseen } from "./unseen.ts";

nothingUnseen("casework", compile(casework));
