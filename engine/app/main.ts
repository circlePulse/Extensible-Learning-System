import "@fontsource-variable/archivo/standard.css";
import "@fontsource-variable/archivo/standard-italic.css";
import "@fontsource-variable/martian-mono/standard.css";
import "./style.css";
import "./palettes/black.css"; // the colours of dark mode. grey.css is the archived first version
import "./palettes/code-sand.css"; // the colours of code. code-white.css is the archived first version
import { mount } from "svelte";
import App from "./App.svelte";
import { restore } from "./lights.ts";

restore();
mount(App, { target: document.getElementById("app")! });
