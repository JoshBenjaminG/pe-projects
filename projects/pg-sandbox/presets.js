// Sample databases for the sandbox.
export const PRESETS = {
  "vetclinic": {
    "name": "Vet clinic (owners, pets, vets, appointments)",
    "setup": "drop table if exists appointments, exam_rooms, vets, pets, owners;\n\ncreate table owners (\n  id serial primary key,\n  name text not null,\n  phone text unique not null,\n  email text\n);\n\ncreate table pets (\n  id serial primary key,\n  name text not null,\n  species text not null check (species in ('dog', 'cat', 'rabbit', 'bird')),\n  birth_date date,\n  owner_id integer not null references owners (id) on delete cascade\n);\n\ncreate table vets (\n  id serial primary key,\n  name text not null,\n  speciality text\n);\n\ncreate table exam_rooms (\n  room_number integer primary key,\n  vet_id integer unique references vets (id)\n);\n\ncreate table appointments (\n  id serial primary key,\n  pet integer not null references pets (id) on delete cascade,\n  vet integer not null references vets (id),\n  appointment_time timestamp not null,\n  reason text not null\n);\n\ninsert into owners (name, phone, email) values\n  ('Dana Ruiz',   '555-0101', 'dana@example.com'),\n  ('Sam Okoye',   '555-0102', null),\n  ('Lee Park',    '555-0103', 'lee@example.com'),\n  ('Priya Shah',  '555-0104', 'priya@example.com');\n\ninsert into pets (name, species, birth_date, owner_id) values\n  ('Biscuit', 'dog',    '2020-04-12', 1),\n  ('Mochi',   'cat',    null,         1),\n  ('Pepper',  'rabbit', '2023-01-30', 2),\n  ('Luna',    'cat',    '2019-08-03', 4),\n  ('Kiwi',    'bird',   null,         4),\n  ('Rex',     'dog',    '2021-11-20', 4);\n\ninsert into vets (name, speciality) values\n  ('Dr. Amira Hale', 'Surgery'),\n  ('Dr. Tom Reyes',  null),\n  ('Dr. Jin Kim',    'Dentistry');\n\ninsert into exam_rooms (room_number, vet_id) values\n  (101, 1),\n  (102, null),\n  (103, 2);\n\ninsert into appointments (pet, vet, appointment_time, reason) values\n  (1, 1, '2026-12-01 09:00', 'annual checkup'),\n  (1, 2, '2026-12-08 14:30', 'limping'),\n  (3, 1, '2026-12-10 11:00', 'dental'),\n  (1, 1, '2026-12-15 10:00', 'follow-up'),\n  (4, 2, '2026-12-03 16:00', 'vaccines'),\n  (6, 2, '2026-12-12 13:15', 'ear infection'),\n  (6, 2, '2026-12-18 09:45', 'recheck');\n",
    "sections": [
      {
        "label": "GROUP BY",
        "title": "practice",
        "prompts": [
          {
            "n": 1,
            "text": "How many pets are there in total?"
          },
          {
            "n": 2,
            "text": "How many pets are there of each species?\nShow the species and the count."
          },
          {
            "n": 3,
            "text": "For each owner who has at least one pet, show the owner's name\nand how many pets they have."
          },
          {
            "n": 4,
            "text": "Same as #3, but include owners who have no pets (show 0 for them)."
          },
          {
            "n": 5,
            "text": "For each pet, show the pet's name and how many appointments it has\nhad. Include pets with no appointments."
          },
          {
            "n": 6,
            "text": "For each vet who has appointments, show the vet's name and the\ndate and time of their most recent appointment."
          },
          {
            "n": 7,
            "text": "For each species, show the species, the total number of pets, and\nthe number of those pets that have a birth date on record."
          },
          {
            "n": 8,
            "text": "How many appointments does each pet have with each vet?\nShow the pet's name, the vet's name, and the count."
          },
          {
            "n": 9,
            "text": "Will this query run? If not, explain why and fix it.\nselect owners.name, owners.phone, count(pets.id)\nfrom owners\ninner join pets on pets.owner_id = owners.id\ngroup by owners.name;"
          },
          {
            "n": 10,
            "text": "Show the name of every owner whose pets have had more than one\nappointment in total, along with that total."
          }
        ]
      }
    ],
    "starter": "-- Vet clinic practice database.\n-- Run with Ctrl+Enter / Cmd+Enter (or F5).\n\nSELECT * FROM pets;\n"
  },
  "bookstore": {
    "name": "Bookstore (LS181 practice set)",
    "setup": "DROP TABLE IF EXISTS order_items, orders, customers, books, authors CASCADE;\n\nCREATE TABLE authors (\n  id serial PRIMARY KEY,\n  name text NOT NULL,\n  country text\n);\n\nCREATE TABLE books (\n  id serial PRIMARY KEY,\n  title text NOT NULL,\n  author_id integer REFERENCES authors (id),\n  genre text NOT NULL,\n  price numeric(5, 2) NOT NULL,\n  published_year integer\n);\n\nCREATE TABLE customers (\n  id serial PRIMARY KEY,\n  first_name text NOT NULL,\n  last_name text NOT NULL,\n  email text NOT NULL UNIQUE,\n  city text,\n  phone text,\n  joined_on date NOT NULL DEFAULT CURRENT_DATE\n);\n\nCREATE TABLE orders (\n  id serial PRIMARY KEY,\n  customer_id integer NOT NULL REFERENCES customers (id),\n  ordered_on date NOT NULL,\n  status text NOT NULL CHECK (status IN ('pending', 'shipped', 'delivered'))\n);\n\nCREATE TABLE order_items (\n  order_id integer REFERENCES orders (id),\n  book_id integer REFERENCES books (id),\n  quantity integer NOT NULL CHECK (quantity > 0),\n  PRIMARY KEY (order_id, book_id)\n);\n\nINSERT INTO authors (name, country) VALUES\n  ('Toni Morrison', 'USA'),\n  ('Haruki Murakami', 'Japan'),\n  ('Chimamanda Ngozi Adichie', 'Nigeria'),\n  ('Ursula K. Le Guin', 'USA'),\n  ('Octavia Butler', 'USA');\n\nINSERT INTO books (title, author_id, genre, price, published_year) VALUES\n  ('Beloved', 1, 'fiction', 16.99, 1987),\n  ('Song of Solomon', 1, 'fiction', 15.50, 1977),\n  ('Norwegian Wood', 2, 'fiction', 14.00, 1987),\n  ('Kafka on the Shore', 2, 'fiction', 17.25, 2002),\n  ('Americanah', 3, 'fiction', 18.00, 2013),\n  ('Half of a Yellow Sun', 3, 'historical', 16.00, 2006),\n  ('The Left Hand of Darkness', 4, 'sci-fi', 13.99, 1969),\n  ('A Wizard of Earthsea', 4, 'fantasy', 12.50, 1968),\n  ('Beowulf', NULL, 'poetry', 9.99, NULL);\n\nINSERT INTO customers (first_name, last_name, email, city, phone, joined_on) VALUES\n  ('Maria', 'Lopez', 'maria@example.com', 'Austin', '512-555-0101', '2025-01-15'),\n  ('James', 'Chen', 'james@example.com', 'Chicago', NULL, '2025-03-02'),\n  ('Priya', 'Patel', 'priya@example.com', 'Austin', '512-555-0144', '2025-06-20'),\n  ('Daniel', 'Okafor', 'daniel@example.com', 'Denver', NULL, '2025-09-09'),\n  ('Emma', 'Brooks', 'emma@example.com', 'Chicago', '312-555-0190', '2026-02-11');\n\nINSERT INTO orders (customer_id, ordered_on, status) VALUES\n  (1, '2026-01-10', 'delivered'),\n  (2, '2026-02-14', 'delivered'),\n  (1, '2026-03-05', 'shipped'),\n  (3, '2026-04-22', 'delivered'),\n  (4, '2026-05-30', 'pending'),\n  (1, '2026-06-18', 'pending');\n\nINSERT INTO order_items (order_id, book_id, quantity) VALUES\n  (1, 1, 1),\n  (1, 3, 2),\n  (2, 5, 1),\n  (3, 7, 1),\n  (3, 8, 1),\n  (3, 1, 1),\n  (4, 5, 2),\n  (4, 6, 1),\n  (5, 3, 1),\n  (6, 4, 1);\n",
    "sections": [
      {
        "title": "BASIC QUERIES",
        "label": "PART 1",
        "prompts": [
          {
            "n": 1,
            "text": "Return every column for every book."
          },
          {
            "n": 2,
            "text": "Return the title and price of every book."
          },
          {
            "n": 3,
            "text": "Return the books that cost less than $15."
          },
          {
            "n": 4,
            "text": "Return every book's title and price, most expensive first."
          },
          {
            "n": 5,
            "text": "Return the three cheapest books."
          },
          {
            "n": 6,
            "text": "Return the customers who live in Austin."
          },
          {
            "n": 7,
            "text": "Return the books whose title contains the word \"the\",\nregardless of capitalization."
          },
          {
            "n": 8,
            "text": "Return the full names of customers who have no phone number on file."
          },
          {
            "n": 9,
            "text": "Return the books published before 1980 or after 2010."
          },
          {
            "n": 10,
            "text": "Return each book's title and its price after a 10% discount.\nName the second column discounted_price."
          },
          {
            "n": 11,
            "text": "Return each book's title, its price, and a third column named\nprice_tier: 'budget' under $14, 'standard' from $14 up to (not\nincluding) $17, and 'premium' for $17 and up."
          }
        ]
      },
      {
        "title": "AGGREGATES",
        "label": "PART 2",
        "prompts": [
          {
            "n": 12,
            "text": "How many customers are there?"
          },
          {
            "n": 13,
            "text": "What is the average book price, rounded to 2 decimal places?"
          },
          {
            "n": 14,
            "text": "How many books are in each genre?"
          },
          {
            "n": 15,
            "text": "Return only the genres that have more than one book."
          },
          {
            "n": 16,
            "text": "How many orders are in each status?"
          },
          {
            "n": 17,
            "text": "For each author_id, return the price of their most expensive book.\nShow the highest price first. Leave out books with no author."
          }
        ]
      },
      {
        "title": "JOINS",
        "label": "PART 3",
        "prompts": [
          {
            "n": 18,
            "text": "Return every book's title next to its author's name. Only include\nbooks that have an author."
          },
          {
            "n": 19,
            "text": "Return every order's id, the customer's full name, and the order date."
          },
          {
            "n": 20,
            "text": "Return every customer's full name and the ids of their orders.\nInclude customers who have never placed an order."
          },
          {
            "n": 21,
            "text": "Return the full names of customers who have never placed an order."
          },
          {
            "n": 22,
            "text": "Return every author's name and every book's title, matched up where\nthey belong together. Include authors with no books AND books\nwith no author."
          },
          {
            "n": 23,
            "text": "Rewrite your answer to #20 so that customers is the SECOND table\nin the join, but the result is the same."
          },
          {
            "n": 24,
            "text": "Return every possible pairing of a customer's first name with a\nbook title. How many rows come back, and why that number?"
          },
          {
            "n": 25,
            "text": "For every book in every order, return the order id, the customer's\nfull name, the book title, and the quantity."
          },
          {
            "n": 26,
            "text": "For each customer who has ordered, return their full name and the\ntotal number of copies they have bought. Most copies first."
          },
          {
            "n": 27,
            "text": "Return each order's id and its total cost (quantity times price,\nsummed over the order). Highest total first."
          }
        ]
      },
      {
        "title": "SUBQUERIES",
        "label": "PART 4",
        "prompts": [
          {
            "n": 28,
            "text": "Return the books that cost more than the average book price."
          },
          {
            "n": 29,
            "text": "Without using a join, return the titles of books that have never\nbeen ordered."
          },
          {
            "n": 30,
            "text": "Without using a join, return the full names of customers who have\nordered 'Americanah'."
          },
          {
            "n": 31,
            "text": "Return the full names of customers who have placed more than one order."
          }
        ]
      },
      {
        "title": "CHANGING THE SCHEMA",
        "label": "PART 5",
        "prompts": [
          {
            "n": 32,
            "text": "Add a column named stock to books. It must be a whole number, can\nnever be negative, and should be 0 when no value is given."
          },
          {
            "n": 33,
            "text": "Change the data type of customers.phone to varchar(20)."
          },
          {
            "n": 34,
            "text": "Rename the column customers.city to home_city."
          },
          {
            "n": 35,
            "text": "Add a rule that a book's price must be greater than 0. Then remove\nthat rule."
          },
          {
            "n": 36,
            "text": "Remove the constraint that links books to authors. Then add it back."
          },
          {
            "n": 37,
            "text": "Make orders.ordered_on use today's date when no value is given."
          },
          {
            "n": 38,
            "text": "Create a table named reviews:\n- an id that numbers itself automatically\n- the book being reviewed and the customer who wrote it, both\npointing to real rows\n- a required rating from 1 to 5\n- optional review text\n- the time it was created, filled in automatically\n- a customer can review the same book only once"
          },
          {
            "n": 39,
            "text": "Find the name of the sequence created for reviews.id. What does it\ndo, and why did it get created?"
          },
          {
            "n": 40,
            "text": "Remove the review text column from reviews. Then remove the\nreviews table entirely."
          }
        ]
      },
      {
        "title": "CHANGING DATA",
        "label": "PART 6",
        "prompts": [
          {
            "n": 41,
            "text": "Add a new customer: Sofia Reyes, sofia@example.com, lives in Denver,\nno phone. Have the statement give back her new id."
          },
          {
            "n": 42,
            "text": "Try to add another customer whose email is maria@example.com.\nWhat happens, and why?"
          },
          {
            "n": 43,
            "text": "Try to add an order_items row with a quantity of 0.\nWhat happens, and why?"
          },
          {
            "n": 44,
            "text": "Try to add an order with the status 'cancelled'.\nWhat happens, and why?"
          },
          {
            "n": 45,
            "text": "Mark every pending order as shipped."
          },
          {
            "n": 46,
            "text": "Raise the price of every sci-fi and fantasy book by $1."
          },
          {
            "n": 47,
            "text": "Delete Emma Brooks. Then try to delete Maria Lopez.\nWhat happens each time, and why are they different?"
          }
        ]
      },
      {
        "title": "EXPLAIN IT (answer in your own words)",
        "label": "PART 7",
        "prompts": [
          {
            "n": 48,
            "text": "Sort each statement into its SQL sublanguage, and name and define\neach sublanguage:\nSELECT, INSERT, UPDATE, DELETE, CREATE TABLE, ALTER TABLE,\nDROP TABLE, GRANT, REVOKE"
          },
          {
            "n": 49,
            "text": "Which primary keys in this database are surrogate keys? Is there a\ncolumn that could have served as a natural key? What makes a good\nor bad natural key?"
          },
          {
            "n": 50,
            "text": "Why does order_items have no id column? What is its primary key,\nand what does that key prevent?"
          },
          {
            "n": 51,
            "text": "Describe the cardinality and modality of each relationship:\na) customers and orders\nb) orders and books\nc) authors and books"
          },
          {
            "n": 52,
            "text": "On paper, draw an ERD of this database in crow's foot notation.\nThen say which level of schema (conceptual, logical, physical)\nyour drawing is, and what the other two levels would show."
          },
          {
            "n": 53,
            "text": "Explain the difference between:\na) WHERE and HAVING\nb) INNER JOIN, LEFT JOIN, RIGHT JOIN, FULL JOIN and CROSS JOIN\nc) a PRIMARY KEY and a UNIQUE NOT NULL column"
          }
        ]
      }
    ],
    "starter": "-- Bookstore practice: pick a prompt from the Practice prompts list.\n-- Run with Ctrl+Enter / Cmd+Enter (or F5).\n\nSELECT * FROM books;\n"
  },
  "students": {
    "name": "Students and enrollments",
    "setup": "DROP TABLE IF EXISTS enrollments, courses, students CASCADE;\n\nCREATE TABLE students (\n  id serial PRIMARY KEY,\n  name text NOT NULL\n);\n\nCREATE TABLE courses (\n  id serial PRIMARY KEY,\n  title text NOT NULL UNIQUE\n);\n\nCREATE TABLE enrollments (\n  student_id integer REFERENCES students (id),\n  course_id integer REFERENCES courses (id),\n  PRIMARY KEY (student_id, course_id)\n);\n\nINSERT INTO students (name) VALUES\n  ('Larry'), ('Curly'), ('Moe'), ('Lena');\n\nINSERT INTO courses (title) VALUES\n  ('Intro to SQL'), ('Relational Design'), ('Joins'), ('Subqueries'), ('Indexes');\n\nINSERT INTO enrollments (student_id, course_id) VALUES\n  (1, 1), (1, 2), (1, 3),\n  (2, 3), (2, 4),\n  (3, 3), (3, 5);\n",
    "sections": [],
    "starter": "SELECT students.name, enrollments.course_id\nFROM students\nINNER JOIN enrollments\n  ON students.id = enrollments.student_id\nWHERE enrollments.course_id = 4;\n"
  },
  "blank": {
    "name": "Blank database",
    "setup": "-- Paste CREATE TABLE and INSERT statements here, then click Load.\n",
    "sections": [],
    "starter": "-- Load your own tables on the left, then query them here.\n"
  }
};
