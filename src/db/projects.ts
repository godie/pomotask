import { db } from './schema'
import type { Project } from '@/types'
import { sanitizeHexColor } from '@/lib/color'

export async function getAllProjects(): Promise<Project[]> {
  return db.projects.toArray()
}

export async function getProjectById(id: string): Promise<Project | undefined> {
  return db.projects.get(id)
}

export async function createProject(data: Omit<Project, 'id' | 'createdAt' | 'updatedAt'>): Promise<Project> {
  const now = Date.now()
  const project: Project = {
    ...data,
    color: sanitizeHexColor(data.color),
    id: crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
  }
  await db.projects.add(project)
  return project
}

export async function updateProject(id: string, data: Partial<Project>): Promise<Project> {
  const now = Date.now()
  const sanitizedData: Partial<Project> =
    data.color !== undefined
      ? { ...data, color: sanitizeHexColor(data.color) }
      : data
  await db.projects.update(id, { ...sanitizedData, updatedAt: now })
  const updated = await db.projects.get(id)
  if (!updated) throw new Error(`Project with id ${id} not found`)
  return updated
}

export async function deleteProject(id: string): Promise<void> {
  await db.transaction('rw', [db.projects, db.tasks], async () => {
    await db.tasks.where('projectId').equals(id).delete()
    await db.projects.delete(id)
  })
}
