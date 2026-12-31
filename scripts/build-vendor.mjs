import { cpSync } from 'node:fs';
import { vendorRegistry, loadPackage, resolvePackages } from '../dist/vendor/registry.js';
resolvePackages(vendorRegistry.map((p) => p.name));
for (const pkg of vendorRegistry) {
  const file = pkg.name + '.rbxm';
  cpSync('src/vendor/packages/' + file, 'dist/vendor/packages/' + file);
  loadPackage(pkg);
}
