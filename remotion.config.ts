import { Config } from "@remotion/cli/config";

type OpenGlRenderer = "swangle" | "angle" | "egl" | "swiftshader" | "vulkan" | "angle-egl";
Config.setChromiumOpenGlRenderer((process.env.REMOTION_GL as OpenGlRenderer) || "angle");
