import "@fontsource-variable/archivo/standard.css";
import "@fontsource-variable/archivo/standard-italic.css";
import "@fontsource-variable/martian-mono/standard.css";
import "./style.css";
import { mount } from "svelte";
import App from "./App.svelte";
import { restore } from "./lights.ts";

restore();
mount(App, { target: document.getElementById("app")! });
