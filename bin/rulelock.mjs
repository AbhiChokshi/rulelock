#!/usr/bin/env node
import { main } from '../src/cli.mjs';

const code = main(process.argv.slice(2));
process.exitCode = code;
