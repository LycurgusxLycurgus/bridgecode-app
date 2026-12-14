import { createFileRoute } from "@tanstack/react-router";
import { EngineSettings } from "../components/settings/EngineSettings";
export const Route = createFileRoute("/_chat/settings/engine")({ component: EngineSettings });
