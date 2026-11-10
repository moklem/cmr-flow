import { z } from 'zod';
import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';

// Must be the first import of registry.ts: zod 4 schemas only get `.openapi()` when they are created
// after this extension ran, and the spec modules create their schemas when they are evaluated.
extendZodWithOpenApi(z);
