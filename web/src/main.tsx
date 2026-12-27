import { render } from "preact";
import { App } from "./app";
import { banner, createEngine } from "./engine";
import "./styles.css";

render(<App engine={createEngine()} banner={banner} />, document.getElementById("app")!);
