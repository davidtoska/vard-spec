import { compile } from "../src/index.ts";
import staff from "./apps/staff.ts";
import { nothingUnseen } from "./unseen.ts";

nothingUnseen("staff", compile(staff));
