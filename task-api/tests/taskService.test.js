const taskService = require('../src/services/taskService');

describe('taskService', () => {
  beforeEach(() => {
    taskService._reset();
  });

  describe('create', () => {
    it('creates a task with defaults applied', () => {
      const task = taskService.create({ title: 'Write tests' });

      expect(task).toMatchObject({
        title: 'Write tests',
        description: '',
        status: 'todo',
        priority: 'medium',
        dueDate: null,
        assignee: null,
        completedAt: null,
      });
      expect(task.id).toEqual(expect.any(String));
      expect(task.createdAt).toEqual(expect.any(String));
    });

    it('honors explicit fields over defaults', () => {
      const task = taskService.create({
        title: 'Ship feature',
        description: 'desc',
        status: 'in_progress',
        priority: 'high',
        dueDate: '2026-01-01T00:00:00.000Z',
      });

      expect(task).toMatchObject({
        title: 'Ship feature',
        description: 'desc',
        status: 'in_progress',
        priority: 'high',
        dueDate: '2026-01-01T00:00:00.000Z',
      });
    });

    it('assigns each task a unique id', () => {
      const a = taskService.create({ title: 'A' });
      const b = taskService.create({ title: 'B' });
      expect(a.id).not.toEqual(b.id);
    });
  });

  describe('getAll', () => {
    it('returns an empty array when there are no tasks', () => {
      expect(taskService.getAll()).toEqual([]);
    });

    it('returns all created tasks', () => {
      taskService.create({ title: 'A' });
      taskService.create({ title: 'B' });
      expect(taskService.getAll()).toHaveLength(2);
    });

    it('returns a copy, not a live reference to internal state', () => {
      taskService.create({ title: 'A' });
      const result = taskService.getAll();
      result.push({ title: 'Injected' });
      expect(taskService.getAll()).toHaveLength(1);
    });
  });

  describe('findById', () => {
    it('finds an existing task by id', () => {
      const created = taskService.create({ title: 'Findme' });
      expect(taskService.findById(created.id)).toEqual(created);
    });

    it('returns undefined for an unknown id', () => {
      expect(taskService.findById('does-not-exist')).toBeUndefined();
    });
  });

  describe('getByStatus', () => {
    // Regression test for bug #1: getByStatus used String.includes(), so a
    // query like status=do matched both "todo" and "done".
    it('matches status exactly, not as a substring', () => {
      taskService.create({ title: 'A', status: 'todo' });
      taskService.create({ title: 'B', status: 'done' });
      taskService.create({ title: 'C', status: 'in_progress' });

      const result = taskService.getByStatus('do');
      expect(result).toEqual([]);
    });

    it('returns only tasks with the exact matching status', () => {
      taskService.create({ title: 'A', status: 'todo' });
      taskService.create({ title: 'B', status: 'done' });
      taskService.create({ title: 'C', status: 'todo' });

      const result = taskService.getByStatus('todo');
      expect(result).toHaveLength(2);
      expect(result.every((t) => t.status === 'todo')).toBe(true);
    });

    it('returns an empty array for a status with no matches', () => {
      taskService.create({ title: 'A', status: 'todo' });
      expect(taskService.getByStatus('done')).toEqual([]);
    });
  });

  describe('getPaginated', () => {
    beforeEach(() => {
      for (let i = 1; i <= 5; i++) {
        taskService.create({ title: `Task ${i}` });
      }
    });

    // Regression test for bug #2: offset was computed as page * limit
    // instead of (page - 1) * limit, so page 1 skipped the first `limit`
    // items entirely.
    it('includes the first item on page 1', () => {
      const result = taskService.getPaginated(1, 2);
      expect(result).toHaveLength(2);
      expect(result[0].title).toBe('Task 1');
      expect(result[1].title).toBe('Task 2');
    });

    it('returns the next slice on page 2', () => {
      const result = taskService.getPaginated(2, 2);
      expect(result.map((t) => t.title)).toEqual(['Task 3', 'Task 4']);
    });

    it('returns a partial page when fewer items remain', () => {
      const result = taskService.getPaginated(3, 2);
      expect(result.map((t) => t.title)).toEqual(['Task 5']);
    });

    it('returns an empty array past the last page', () => {
      expect(taskService.getPaginated(10, 2)).toEqual([]);
    });

    it('falls back to page 1 for a non-positive page number', () => {
      expect(taskService.getPaginated(0, 2)).toEqual(taskService.getPaginated(1, 2));
      expect(taskService.getPaginated(-1, 2)).toEqual(taskService.getPaginated(1, 2));
    });

    it('falls back to a default limit for a non-positive limit', () => {
      const result = taskService.getPaginated(1, 0);
      expect(result).toHaveLength(5);
    });
  });

  describe('getStats', () => {
    it('counts tasks by status', () => {
      taskService.create({ title: 'A', status: 'todo' });
      taskService.create({ title: 'B', status: 'todo' });
      taskService.create({ title: 'C', status: 'in_progress' });
      taskService.create({ title: 'D', status: 'done' });

      const stats = taskService.getStats();
      expect(stats).toMatchObject({ todo: 2, in_progress: 1, done: 1 });
    });

    it('returns zeroed counts when there are no tasks', () => {
      expect(taskService.getStats()).toEqual({ todo: 0, in_progress: 0, done: 0, overdue: 0 });
    });

    it('counts a task with a past dueDate that is not done as overdue', () => {
      taskService.create({ title: 'Late', dueDate: '2020-01-01T00:00:00.000Z' });
      expect(taskService.getStats().overdue).toBe(1);
    });

    it('does not count a done task with a past dueDate as overdue', () => {
      const task = taskService.create({ title: 'Late but done', dueDate: '2020-01-01T00:00:00.000Z' });
      taskService.completeTask(task.id);
      expect(taskService.getStats().overdue).toBe(0);
    });

    it('does not count a task with a future dueDate as overdue', () => {
      taskService.create({ title: 'Future', dueDate: '2099-01-01T00:00:00.000Z' });
      expect(taskService.getStats().overdue).toBe(0);
    });

    it('does not count a task with no dueDate as overdue', () => {
      taskService.create({ title: 'No due date' });
      expect(taskService.getStats().overdue).toBe(0);
    });
  });

  describe('update', () => {
    it('updates whitelisted fields on an existing task', () => {
      const created = taskService.create({ title: 'Old title' });
      const updated = taskService.update(created.id, { title: 'New title', priority: 'high' });

      expect(updated.title).toBe('New title');
      expect(updated.priority).toBe('high');
    });

    it('returns null for an unknown id', () => {
      expect(taskService.update('does-not-exist', { title: 'X' })).toBeNull();
    });

    it('leaves fields not present in the request unchanged', () => {
      const created = taskService.create({ title: 'A', priority: 'high' });
      const updated = taskService.update(created.id, { title: 'B' });
      expect(updated.priority).toBe('high');
    });

    // Regression test for bug #4: update() used to spread the entire
    // request body onto the stored task, so a client could overwrite id,
    // createdAt, or completedAt, or inject arbitrary unknown fields.
    it('ignores attempts to overwrite id and createdAt', () => {
      const created = taskService.create({ title: 'A' });
      const updated = taskService.update(created.id, {
        id: 'HACKED-ID',
        createdAt: '1999-01-01T00:00:00.000Z',
      });

      expect(updated.id).toBe(created.id);
      expect(updated.createdAt).toBe(created.createdAt);
    });

    it('ignores unknown fields not part of the task schema', () => {
      const created = taskService.create({ title: 'A' });
      const updated = taskService.update(created.id, { notAField: 'sneaky' });
      expect(updated.notAField).toBeUndefined();
    });

    it('does not allow assignee to be set through a generic update', () => {
      const created = taskService.create({ title: 'A' });
      const updated = taskService.update(created.id, { assignee: 'Bob' });
      expect(updated.assignee).toBeNull();
    });
  });

  describe('remove', () => {
    it('removes an existing task and returns true', () => {
      const created = taskService.create({ title: 'A' });
      expect(taskService.remove(created.id)).toBe(true);
      expect(taskService.findById(created.id)).toBeUndefined();
    });

    it('returns false for an unknown id', () => {
      expect(taskService.remove('does-not-exist')).toBe(false);
    });
  });

  describe('completeTask', () => {
    it('sets status to done and stamps completedAt', () => {
      const created = taskService.create({ title: 'A' });
      const completed = taskService.completeTask(created.id);

      expect(completed.status).toBe('done');
      expect(completed.completedAt).toEqual(expect.any(String));
    });

    it('returns null for an unknown id', () => {
      expect(taskService.completeTask('does-not-exist')).toBeNull();
    });
  });

  describe('assignTask', () => {
    it('sets the assignee on an existing task', () => {
      const created = taskService.create({ title: 'A' });
      const assigned = taskService.assignTask(created.id, 'Kumar');
      expect(assigned.assignee).toBe('Kumar');
    });

    it('allows re-assigning a task that already has an assignee', () => {
      const created = taskService.create({ title: 'A' });
      taskService.assignTask(created.id, 'Kumar');
      const reassigned = taskService.assignTask(created.id, 'Priya');
      expect(reassigned.assignee).toBe('Priya');
    });

    it('returns null for an unknown id', () => {
      expect(taskService.assignTask('does-not-exist', 'Kumar')).toBeNull();
    });
  });
});
