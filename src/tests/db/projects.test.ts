import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getAllProjects,
  createProject,
  getProjectById,
  updateProject,
  deleteProject,
} from "@/db/projects";
import { db } from "@/db/schema";

const mockTasksDelete = vi.fn(async () => 0);

vi.mock("@/db/schema", () => ({
  db: {
    projects: {
      toArray: vi.fn(),
      get: vi.fn(),
      add: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    tasks: {
      where: vi.fn(() => ({
        equals: vi.fn(() => ({ delete: mockTasksDelete })),
      })),
    },
    transaction: vi.fn(async (_mode: string, _tables: unknown, cb: () => Promise<void>) => cb()),
  },
}));

describe("db/projects", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("getAllProjects calls db.projects.toArray", async () => {
    const mockProjects = [{ id: "1", name: "Test" }];
    vi.mocked(db.projects.toArray).mockResolvedValue(mockProjects as any);

    const result = await getAllProjects();

    expect(db.projects.toArray).toHaveBeenCalled();
    expect(result).toEqual(mockProjects);
  });

  it("createProject adds a project with generated fields", async () => {
    const projectData = { name: "New Project", color: "#ff0000" };

    const result = await createProject(projectData);

    expect(db.projects.add).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "New Project",
        color: "#ff0000",
        id: expect.any(String),
        createdAt: expect.any(Number),
        updatedAt: expect.any(Number),
      }),
    );
    expect(result.name).toBe("New Project");
  });

  describe("getProjectById", () => {
    it("returns correct project when found", async () => {
      const mockProject = {
        id: "123",
        name: "Test Project",
        color: "#ff0000",
        createdAt: 1000,
        updatedAt: 1000,
      };
      vi.mocked(db.projects.get).mockResolvedValue(mockProject as any);

      const result = await getProjectById("123");

      expect(db.projects.get).toHaveBeenCalledWith("123");
      expect(result).toEqual(mockProject);
    });

    it("returns undefined when project not found", async () => {
      vi.mocked(db.projects.get).mockResolvedValue(undefined);

      const result = await getProjectById("nonexistent");

      expect(result).toBeUndefined();
    });
  });

  describe("updateProject", () => {
    it("updates and returns updated project", async () => {
      const updatedProject = {
        id: "123",
        name: "Updated",
        color: "#ff0000",
        createdAt: 1000,
        updatedAt: 2000,
      };
      vi.mocked(db.projects.get).mockResolvedValue(updatedProject as any);

      const result = await updateProject("123", { name: "Updated" });

      expect(db.projects.update).toHaveBeenCalledWith(
        "123",
        expect.objectContaining({
          name: "Updated",
          updatedAt: expect.any(Number),
        }),
      );
      expect(result).toEqual(updatedProject);
    });

    it("throws error when project not found", async () => {
      vi.mocked(db.projects.get).mockResolvedValue(undefined);

      await expect(
        updateProject("nonexistent", { name: "Test" }),
      ).rejects.toThrow("Project with id nonexistent not found");
    });

    it("sanitizes invalid color values on update without touching omitted color", async () => {
      const updatedProject = {
        id: "123",
        name: "Updated",
        color: "#6366f1",
        createdAt: 1000,
        updatedAt: 2000,
      };
      vi.mocked(db.projects.get).mockResolvedValue(updatedProject as any);

      await updateProject("123", {
        color:
          "#ff2d78, transparent), url(https://canary.invalid/css-marker.png), linear-gradient(90deg, #ff2d78",
      });

      expect(db.projects.update).toHaveBeenCalledWith(
        "123",
        expect.objectContaining({
          color: "#6366f1",
          updatedAt: expect.any(Number),
        }),
      );
    });
  });

  it("createProject sanitizes invalid color values to default #6366f1", async () => {
    const result = await createProject({
      name: "Unsafe Color Project",
      color: "url(https://canary.invalid/css-marker.png)",
    });

    expect(db.projects.add).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Unsafe Color Project",
        color: "#6366f1",
      }),
    );
    expect(result.color).toBe("#6366f1");
  });

  it("deleteProject cascades to the project's tasks", async () => {
    await deleteProject("123");

    expect(mockTasksDelete).toHaveBeenCalled();
    expect(db.projects.delete).toHaveBeenCalledWith("123");
  });
});
