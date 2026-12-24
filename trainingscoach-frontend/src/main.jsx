import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import Slot from "./components/Slot";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <Slot><App /></Slot>
  </React.StrictMode>
);
