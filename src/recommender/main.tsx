import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RecommenderApp } from "./RecommenderApp";
import "./recommender.css";

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <RecommenderApp />
    </StrictMode>,
);
