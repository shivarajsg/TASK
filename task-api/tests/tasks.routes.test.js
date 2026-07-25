const request = require('supertest');
const app = require('../src/app');
const taskService = require('../src/services/taskService');

describe('Task API routes', () => {
  beforeEach(() => {
    taskService._reset();
  });

  describe('POST /tasks', () => {
    it('creates a task and returns 201', async () => {
      const res = await request(app).post('/tasks').send({ title: 'Write tests', priority: 'high' });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ title: 'Write tests', priority: 'high', status: 'todo' });
      expect(res.body.id).toEqual(expect.any(String));
    });

    it('rejects a missing title with 400', async () => {
      const res = await request(app).post('/tasks').send({});
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/title/i);
    });

    it('rejects a whitespace-only title with 400', async () => {
      const res = await request(app).post('/tasks').send({ title: '   ' });
      expect(res.status).toBe(400);
    });

    it('rejects an invalid status with 400', async () => {
      const res = await request(app).post('/tasks').send({ title: 'A', status: 'bogus' });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/status/i);
    });

    it('rejects an invalid priority with 400', async () => {
      const res = await request(app).post('/tasks').send({ title: 'A', priority: 'urgent' });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/priority/i);
    });

    it('rejects a malformed dueDate with 400', async () => {
      const res = await request(app).post('/tasks').send({ title: 'A', dueDate: 'not-a-date' });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/dueDate/i);
    });

    // Regression test: malformed JSON in the request body used to bubble up
    // as an unhandled 500 instead of a 400.
    it('returns 400 (not 500) for a malformed JSON body', async () => {
      const res = await request(app)
        .post('/tasks')
        .set('Content-Type', 'application/json')
        .send('{"title":');

      expect(res.status).toBe(400);
    });
  });

  describe('unexpected errors', () => {
    it('returns a generic 500 without leaking internal error details', async () => {
      const spy = jest.spyOn(taskService, 'getAll').mockImplementation(() => {
        throw new Error('boom: unexpected db failure with sensitive stack info');
      });

      const res = await request(app).get('/tasks');

      expect(res.status).toBe(500);
      expect(res.body).toEqual({ error: 'Internal server error' });
      expect(JSON.stringify(res.body)).not.toMatch(/boom/);

      spy.mockRestore();
    });
  });

  describe('GET /tasks', () => {
    it('returns an empty array when there are no tasks', async () => {
      const res = await request(app).get('/tasks');
      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });

    it('returns all tasks', async () => {
      await request(app).post('/tasks').send({ title: 'A' });
      await request(app).post('/tasks').send({ title: 'B' });

      const res = await request(app).get('/tasks');
      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(2);
    });

    it('filters by status using an exact match', async () => {
      await request(app).post('/tasks').send({ title: 'A', status: 'todo' });
      await request(app).post('/tasks').send({ title: 'B', status: 'done' });

      const res = await request(app).get('/tasks?status=todo');
      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0].title).toBe('A');
    });

    it('does not substring-match a status filter', async () => {
      await request(app).post('/tasks').send({ title: 'A', status: 'todo' });
      await request(app).post('/tasks').send({ title: 'B', status: 'done' });

      const res = await request(app).get('/tasks?status=do');
      expect(res.body).toEqual([]);
    });

    it('paginates results and includes the first item on page 1', async () => {
      await request(app).post('/tasks').send({ title: 'A' });
      await request(app).post('/tasks').send({ title: 'B' });
      await request(app).post('/tasks').send({ title: 'C' });

      const res = await request(app).get('/tasks?page=1&limit=2');
      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(2);
      expect(res.body[0].title).toBe('A');
    });

    it('falls back to page 1 / limit 10 for non-numeric query params', async () => {
      await request(app).post('/tasks').send({ title: 'A' });

      const res = await request(app).get('/tasks?page=abc&limit=xyz');
      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
    });

    it('returns the second page of results', async () => {
      await request(app).post('/tasks').send({ title: 'A' });
      await request(app).post('/tasks').send({ title: 'B' });
      await request(app).post('/tasks').send({ title: 'C' });

      const res = await request(app).get('/tasks?page=2&limit=2');
      expect(res.body).toHaveLength(1);
      expect(res.body[0].title).toBe('C');
    });
  });

  describe('GET /tasks/stats', () => {
    it('returns counts by status and overdue count', async () => {
      await request(app).post('/tasks').send({ title: 'A', status: 'todo' });
      await request(app).post('/tasks').send({ title: 'B', status: 'done' });
      await request(app).post('/tasks').send({ title: 'C', dueDate: '2020-01-01T00:00:00.000Z' });

      const res = await request(app).get('/tasks/stats');
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ todo: 2, done: 1, overdue: 1 });
    });

    it('is not shadowed by the /:id-style routes', async () => {
      // Regression guard: /tasks/stats must resolve to the stats handler,
      // not be swallowed by a dynamic /:id route.
      const res = await request(app).get('/tasks/stats');
      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('overdue');
    });
  });

  describe('PUT /tasks/:id', () => {
    it('updates an existing task and returns it', async () => {
      const created = (await request(app).post('/tasks').send({ title: 'Old' })).body;

      const res = await request(app).put(`/tasks/${created.id}`).send({ title: 'New', priority: 'high' });
      expect(res.status).toBe(200);
      expect(res.body.title).toBe('New');
      expect(res.body.priority).toBe('high');
    });

    it('returns 404 for an unknown id', async () => {
      const res = await request(app).put('/tasks/does-not-exist').send({ title: 'New' });
      expect(res.status).toBe(404);
    });

    it('rejects an empty title with 400', async () => {
      const created = (await request(app).post('/tasks').send({ title: 'Old' })).body;
      const res = await request(app).put(`/tasks/${created.id}`).send({ title: '' });
      expect(res.status).toBe(400);
    });

    it('rejects an invalid status with 400', async () => {
      const created = (await request(app).post('/tasks').send({ title: 'Old' })).body;
      const res = await request(app).put(`/tasks/${created.id}`).send({ status: 'bogus' });
      expect(res.status).toBe(400);
    });

    // Regression test for bug #4 (mass assignment).
    it('does not allow the request body to overwrite id or createdAt', async () => {
      const created = (await request(app).post('/tasks').send({ title: 'Old' })).body;

      const res = await request(app)
        .put(`/tasks/${created.id}`)
        .send({ title: 'New', id: 'HACKED-ID', createdAt: '1999-01-01T00:00:00.000Z', extra: 'sneaky' });

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(created.id);
      expect(res.body.createdAt).toBe(created.createdAt);
      expect(res.body.extra).toBeUndefined();

      // The task must still be reachable by its original id.
      const refetch = await request(app).get('/tasks');
      expect(refetch.body.find((t) => t.id === created.id)).toBeDefined();
    });
  });

  describe('DELETE /tasks/:id', () => {
    it('deletes an existing task and returns 204', async () => {
      const created = (await request(app).post('/tasks').send({ title: 'A' })).body;

      const res = await request(app).delete(`/tasks/${created.id}`);
      expect(res.status).toBe(204);

      const list = await request(app).get('/tasks');
      expect(list.body).toEqual([]);
    });

    it('returns 404 for an unknown id', async () => {
      const res = await request(app).delete('/tasks/does-not-exist');
      expect(res.status).toBe(404);
    });
  });

  describe('PATCH /tasks/:id/complete', () => {
    it('marks a task as done and stamps completedAt', async () => {
      const created = (await request(app).post('/tasks').send({ title: 'A' })).body;

      const res = await request(app).patch(`/tasks/${created.id}/complete`);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('done');
      expect(res.body.completedAt).toEqual(expect.any(String));
    });

    it('returns 404 for an unknown id', async () => {
      const res = await request(app).patch('/tasks/does-not-exist/complete');
      expect(res.status).toBe(404);
    });
  });

  describe('PATCH /tasks/:id/assign', () => {
    it('assigns a task and returns it', async () => {
      const created = (await request(app).post('/tasks').send({ title: 'A' })).body;

      const res = await request(app).patch(`/tasks/${created.id}/assign`).send({ assignee: 'Kumar' });
      expect(res.status).toBe(200);
      expect(res.body.assignee).toBe('Kumar');
    });

    it('returns 404 for an unknown id', async () => {
      const res = await request(app).patch('/tasks/does-not-exist/assign').send({ assignee: 'Kumar' });
      expect(res.status).toBe(404);
    });

    it('rejects a missing assignee with 400', async () => {
      const created = (await request(app).post('/tasks').send({ title: 'A' })).body;
      const res = await request(app).patch(`/tasks/${created.id}/assign`).send({});
      expect(res.status).toBe(400);
    });

    it('rejects an empty-string assignee with 400', async () => {
      const created = (await request(app).post('/tasks').send({ title: 'A' })).body;
      const res = await request(app).patch(`/tasks/${created.id}/assign`).send({ assignee: '   ' });
      expect(res.status).toBe(400);
    });

    it('rejects a non-string assignee with 400', async () => {
      const created = (await request(app).post('/tasks').send({ title: 'A' })).body;
      const res = await request(app).patch(`/tasks/${created.id}/assign`).send({ assignee: 42 });
      expect(res.status).toBe(400);
    });

    it('allows re-assigning a task that already has an assignee', async () => {
      const created = (await request(app).post('/tasks').send({ title: 'A' })).body;
      await request(app).patch(`/tasks/${created.id}/assign`).send({ assignee: 'Kumar' });

      const res = await request(app).patch(`/tasks/${created.id}/assign`).send({ assignee: 'Priya' });
      expect(res.status).toBe(200);
      expect(res.body.assignee).toBe('Priya');
    });

    it('trims surrounding whitespace on the assignee name', async () => {
      const created = (await request(app).post('/tasks').send({ title: 'A' })).body;
      const res = await request(app).patch(`/tasks/${created.id}/assign`).send({ assignee: '  Kumar  ' });
      expect(res.body.assignee).toBe('Kumar');
    });
  });
});
