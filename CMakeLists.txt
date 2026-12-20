cmake_minimum_required(VERSION 3.16)
project(hexseq CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

# The engine: plain C++, no dependencies. Link this from a JUCE project later.
add_library(hexseq_engine STATIC engine/src/engine.cpp)
target_include_directories(hexseq_engine PUBLIC engine/include)

add_executable(hexseq_tests tests/engine_tests.cpp)
target_link_libraries(hexseq_tests PRIVATE hexseq_engine)

enable_testing()
add_test(NAME engine COMMAND hexseq_tests)
