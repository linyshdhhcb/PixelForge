import type { FastifyInstance, FastifyRequest } from "fastify";
import { RecipeImport, RecipeSelection } from "@/contracts/recipe-pack";
import type { Studio } from "../studio";
import { HttpError, readJson } from "../http";
import { localSettingsOnly } from "../runtime-settings";
import { measure } from "../observability";
import { demo, demoScene, official } from "./official";
import { copyDraft, exportRecipe, importRecipe } from "./recipes";
type Scoped = { Params: { projectId: string; id: string } };

export function starterRoutes(app: FastifyInstance, ctx: Studio) {
  const url = "/api/v1/projects/:projectId/recipes";
  const local = (req: FastifyRequest) => localSettingsOnly(req.headers["x-pixelforge-public-proxy"] === "1");
  const absent = () => new HttpError(404, "not_found", "Example not installed.");
  app.get("/api/v1/projects/prj_local/starter", (req) => {
    local(req);
    return measure(
      "starter.open",
      async () => ({ demo: await demo(ctx.db), imports: process.env.PIXELFORGE_RECIPE_IMPORT !== "0" }),
      "api",
    );
  });
  app.post("/api/v1/projects/prj_local/recipe-import", (req) => {
    local(req);
    return measure(
      "recipe.import",
      () => importRecipe(ctx, Buffer.from(readJson(req, RecipeImport).archive, "base64")),
      "api",
    );
  });
  app.get<Scoped>(url + "/scene", async (req) => {
    local(req);
    const scene = await demoScene(ctx.db, req.params.projectId);
    if (!scene) throw absent();
    return { snapshot: scene };
  });
  app.get<Scoped>(url + "/godot", async (req, reply) => {
    local(req);
    if ((await demo(ctx.db))?.projectId !== req.params.projectId) throw absent();
    const bytes = await measure("starter.download", async () => (await official()).file("godot.zip"), "api", {
      projectId: req.params.projectId,
    });
    return reply
      .type("application/zip")
      .header("content-disposition", 'attachment; filename="cangchaofang-godot43.zip"')
      .send(bytes);
  });
  app.get<Scoped>(url + "/view/:id", async (req) => {
    local(req);
    const { projectId, id } = req.params;
    return measure("recipe.open", async () => (await exportRecipe(ctx, projectId, id)).info, "api", {
      projectId,
      revisionId: id,
    });
  });
  app.get<Scoped>(url + "/download/:id", async (req, reply) => {
    local(req);
    const { projectId, id } = req.params;
    const { bytes } = await measure("recipe.export", () => exportRecipe(ctx, projectId, id), "api", {
      projectId,
      revisionId: id,
    });
    return reply
      .type("application/zip")
      .header("content-disposition", 'attachment; filename="pixelforge-recipe.zip"')
      .send(Buffer.from(bytes));
  });
  app.post<Scoped>(url + "/draft", (req) => {
    local(req);
    return measure(
      "recipe.copy",
      () => copyDraft(ctx, req.params.projectId, readJson(req, RecipeSelection).revisionId),
      "api",
      { projectId: req.params.projectId },
    );
  });
  app.get<Scoped>(url + "/draft/:id", (req) => {
    local(req);
    const result = ctx.db.get(
      "SELECT id draftId,source_project_id projectId,source_revision_id revisionId,request FROM recipe_drafts WHERE id=:id AND source_project_id=:projectId",
      req.params,
    );
    if (!result) throw absent();
    return result;
  });
  app.delete<Scoped>(url + "/draft/:id", (req) => {
    local(req);
    ctx.db.run("DELETE FROM recipe_drafts WHERE id=:id AND source_project_id=:projectId", req.params);
    return { removed: true };
  });
}
