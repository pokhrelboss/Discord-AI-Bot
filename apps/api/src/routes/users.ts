import type { FastifyPluginAsync } from 'fastify';

const usersRoute: FastifyPluginAsync = async (fastify) => {
  fastify.get('/', async (_request, reply) => reply.send({ users: [] }));
  fastify.get('/:userId', async (request, reply) => {
    const { userId } = request.params as { userId: string };
    return reply.send({ userId });
  });
};

export default usersRoute;
