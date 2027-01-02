import { compile } from "../src/index.ts";
import planner from "./apps/planner.ts";
import { nothingUnseen } from "./unseen.ts";

nothingUnseen("planner", compile(planner));
