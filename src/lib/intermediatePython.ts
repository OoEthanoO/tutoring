// Tutor-only question catalog. Never include solutions or homework in this response.
export const intermediatePython = [
  {
    "title": "11.1: Introduction to Tuples",
    "prompt": "Create a tuple containing the names of three cities. Print the last city in the tuple using its index."
  },
  {
    "title": "11.2: Tuple Unpacking",
    "prompt": "Given the tuple coordinates = (45.5, -73.6), unpack it into two variables named latitude and longitude. Print both variables."
  },
  {
    "title": "11.3: Introduction to Sets",
    "prompt": "Create a set called lucky_numbers containing 3, 7, and 21. Add the number 9 to the set and print the set."
  },
  {
    "title": "11.4: Nested Data Structures",
    "prompt": "Create a dictionary named pizza with a key \"size\" set to \"large\" and a key \"toppings\" set to a list of three toppings. Print the first topping."
  },
  {
    "title": "12.1: String Indexing and the len Function",
    "prompt": "Create a variable city = \"Toronto\". Print the first character using a positive index and the last character using a negative index."
  },
  {
    "title": "12.2: Common String Methods",
    "prompt": "Create a variable phrase = \"stay calm\". Use a string method to print the phrase in all capital letters."
  },
  {
    "title": "12.3: Slicing Strings and Lists",
    "prompt": "Create a variable language = \"Python\". Use a slice to print only the first three letters."
  },
  {
    "title": "12.4: f-Strings",
    "prompt": "Create a variable item = \"notebook\" and a variable price = 3.5. Use one f-string to print a sentence that includes both values."
  },
  {
    "title": "13.1: Splitting and Joining Strings",
    "prompt": "Create a variable sentence = \"I love learning Python\". Split it into a list of words and print the list."
  },
  {
    "title": "13.2: Sorting and Reversing Lists",
    "prompt": "Create a list of four numbers in random order. Sort the list in descending order and print it."
  },
  {
    "title": "13.3: Membership Checks and Built-in Math Functions",
    "prompt": "Create a list pets = [\"dog\", \"cat\", \"fish\"]. Use an if statement with the in keyword to print \"Found it\" if \"cat\" is in the list, and \"Not here\" otherwise."
  },
  {
    "title": "13.4: List Comprehensions",
    "prompt": "Create a list values = [5, 10, 15]. Use a list comprehension to build a new list where every value is doubled. Print the new list."
  },
  {
    "title": "14.1: Looping with Indexes",
    "prompt": "Create a list of three colors. Use a for loop with range and len to print each color along with its index number."
  },
  {
    "title": "14.2: The enumerate Function",
    "prompt": "Create a list of three menu items. Use enumerate to print a numbered menu that starts counting at 1, like \"1. Pizza\"."
  },
  {
    "title": "14.3: Looping Through Dictionaries",
    "prompt": "Create a dictionary prices = {\"apple\": 2, \"banana\": 1}. Loop through the values and print each price."
  },
  {
    "title": "14.4: Nested Loops",
    "prompt": "Create a list sizes = [\"small\", \"large\"] and a list drinks = [\"tea\", \"juice\"]. Use a nested loop to print every combination of size and drink."
  },
  {
    "title": "15.1: The try and except Blocks",
    "prompt": "Ask the user for a number with input and try to convert it to an integer inside a try block. If it fails, print \"Please type digits only\" in the except block."
  },
  {
    "title": "15.2: Catching Specific Exceptions",
    "prompt": "Create a dictionary settings = {\"volume\": 5}. Inside a try block, print settings[\"brightness\"]. Catch the KeyError and print \"That setting does not exist\"."
  },
  {
    "title": "15.3: The else and finally Blocks",
    "prompt": "Write a try block that converts the string \"42\" to an integer. Add an except block for ValueError, and an else block that prints \"Conversion worked\"."
  },
  {
    "title": "15.4: Validating User Input",
    "prompt": "Write a loop that keeps asking the user for a positive number. Use try and except to reject text, and an if check with continue to reject numbers that are zero or below. Break when a valid number is entered and print it."
  },
  {
    "title": "16.1: Opening and Reading Files",
    "prompt": "Create a file called quotes.txt containing one sentence you like. Write a program that opens the file, reads it, prints the content, and closes the file.",
    "starter": "\n# %% file: quotes.txt\n"
  },
  {
    "title": "16.2: Reading Files Line by Line",
    "prompt": "Write a program that opens notes.txt and counts how many lines it has using a for loop and a counter variable. Print the count.",
    "starter": "\n# %% file: notes.txt\nPlan\nBuild\nTest\n"
  },
  {
    "title": "16.3: Writing and Appending to Files",
    "prompt": "Write a program that asks the user for their favorite color, saves it into a file called color.txt, then opens the file again in reading mode and prints the content back."
  },
  {
    "title": "16.4: The with Statement",
    "prompt": "Rewrite this code using a with statement: file = open(\"quotes.txt\") followed by print(file.read()) and file.close().",
    "starter": "\n# %% file: quotes.txt\nEvery step counts.\n"
  },
  {
    "title": "17.1: Importing Modules and the math Module",
    "prompt": "Import the math module and calculate the area of a circle with a radius of 5 using math.pi. Print the result."
  },
  {
    "title": "17.2: The random Module",
    "prompt": "Simulate rolling two six-sided dice using random.randint. Print each roll and the total of both dice."
  },
  {
    "title": "17.3: Import Variations",
    "prompt": "Use the from style to import only randint from the random module. Simulate one roll of a twenty-sided die and print it."
  },
  {
    "title": "17.4: Creating Your Own Modules",
    "prompt": "Create a file mymath.py containing a function double that takes a number and returns it multiplied by 2. In a separate main file, import mymath and print the result of doubling 21.",
    "starter": "\n# %% file: mymath.py\n"
  },
  {
    "title": "18.1: Default Parameter Values",
    "prompt": "Define a function order_coffee with a parameter size that defaults to \"medium\". The function prints an f-string like \"One medium coffee\". Call it once with no arguments and once with \"large\"."
  },
  {
    "title": "18.2: Keyword Arguments",
    "prompt": "Define a function make_sandwich with parameters bread and filling. Call it using keyword arguments in reverse order, passing filling=\"turkey\" and bread=\"rye\". Print the combination inside the function."
  },
  {
    "title": "18.3: Accepting Any Number of Arguments",
    "prompt": "Define a function biggest that accepts any number of arguments using *args and returns the largest one using max. Call it with four numbers and print the result."
  },
  {
    "title": "18.4: Lambda Functions",
    "prompt": "Create a lambda called add that takes two parameters and returns their sum. Call it with 3 and 9 and print the result."
  },
  {
    "title": "19.1: Defining Classes and Creating Objects",
    "prompt": "Define a class Book with an __init__ method that stores a title and an author. Create one Book object and print its title."
  },
  {
    "title": "19.2: Adding Methods to a Class",
    "prompt": "Define a class Counter with an attribute count starting at 0 in __init__. Add a method increase that adds 1 to count. Create a Counter, call increase twice, and print the count."
  },
  {
    "title": "19.3: The str Method",
    "prompt": "Add a __str__ method to a Book class with title and author attributes so that printing the object shows \"Dune by Frank Herbert\". Create the object and print it."
  },
  {
    "title": "19.4: Inheritance Basics",
    "prompt": "Using the Animal class from the example, create a child class Dog that overrides speak to print the dog's name followed by \"says woof\". Create a Dog and call speak.",
    "starter": "class Animal:\n    def __init__(self, name):\n        self.name = name\n\n    def speak(self):\n        print(f\"{self.name} makes a sound\")\n\n"
  },
  {
    "title": "20.1: Planning the Program",
    "prompt": "Write a menu skeleton for a different app of your choice, such as a journal or a music playlist. It should have two placeholder feature functions plus a quit option, all driven by a while True loop."
  },
  {
    "title": "20.2: Building the Core Features",
    "prompt": "Add a remove_task function to the project. It should show the tasks, ask for a task number, convert it to an index, check the index is valid, and use pop to delete that task.",
    "starter": "tasks = [\n    {\"name\": \"Study\", \"done\": False},\n    {\"name\": \"Read\", \"done\": True},\n    {\"name\": \"Play\", \"done\": False}\n]\n\ndef view_tasks():\n    if len(tasks) == 0:\n        print(\"No tasks yet\")\n    for i, task in enumerate(tasks):\n        if task[\"done\"]:\n            print(f\"{i + 1}. [x] {task['name']}\")\n        else:\n            print(f\"{i + 1}. [ ] {task['name']}\")\n\n"
  },
  {
    "title": "20.3: Saving and Loading with Files",
    "prompt": "Write a save_notes function that takes a list of strings called notes as a parameter and writes each one on its own line to notes.txt using a with statement."
  },
  {
    "title": "20.4: Hardening the Program and Final Review",
    "prompt": "Take the remove_task function from Subunit 20.2 and harden it with try and except so that entering text instead of a number prints \"Please enter a number\" and returns without crashing.",
    "starter": "tasks = [\n    {\"name\": \"Study\", \"done\": False},\n    {\"name\": \"Read\", \"done\": True},\n    {\"name\": \"Play\", \"done\": False}\n]\n\ndef view_tasks():\n    if len(tasks) == 0:\n        print(\"No tasks yet\")\n    for i, task in enumerate(tasks):\n        if task[\"done\"]:\n            print(f\"{i + 1}. [x] {task['name']}\")\n        else:\n            print(f\"{i + 1}. [ ] {task['name']}\")\n\ndef save_tasks():\n    with open(\"tasks.txt\", \"w\") as file:\n        for task in tasks:\n            file.write(f\"{task['name']},{task['done']}\\n\")\n\n# Paste your remove_task function from 20.2 below.\n"
  }
];
