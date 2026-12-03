import dataSource from "../data-source";
import { seedDatabase } from "./seed";

async function main() {
  await dataSource.initialize();
  console.log("Connected to database");
  await seedDatabase(dataSource);
  await dataSource.destroy();
  console.log("Done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
